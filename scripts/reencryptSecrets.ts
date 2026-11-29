import { Pool } from 'pg';
import { decryptSecret, encryptSecret, getActiveEncryptionKeyId, needsReencryption } from '../server/crypto.ts';
import { getServerConfig } from '../server/env.ts';

async function main() {
  const cfg = getServerConfig();
  if (!cfg.databaseUrl) {
    throw new Error('DATABASE_URL is required to run secret re-encryption.');
  }
  if (!cfg.encryptionKeyHexOrBase64) {
    throw new Error('ENCRYPTION_KEY (new target key) is required.');
  }

  const targetKeyId = getActiveEncryptionKeyId();
  const dryRun = process.argv.includes('--dry-run');
  const pool = new Pool({
    connectionString: cfg.databaseUrl,
    ssl: cfg.databaseSsl ? { rejectUnauthorized: false } : false,
  });

  const client = await pool.connect();
  let integrationsUpdated = 0;
  let backupsUpdated = 0;

  try {
    await client.query('BEGIN');

    const integRows = await client.query<{
      id: string;
      credentials_encrypted: string | null;
      webhook_secret_encrypted: string | null;
    }>(
      `SELECT id, credentials_encrypted, webhook_secret_encrypted
       FROM tenant_integrations
       FOR UPDATE`
    );

    for (const row of integRows.rows) {
      let nextCreds = row.credentials_encrypted;
      let nextWh = row.webhook_secret_encrypted;
      let changed = false;

      if (nextCreds && needsReencryption(nextCreds, targetKeyId)) {
        const plain = decryptSecret(nextCreds);
        nextCreds = encryptSecret(plain);
        changed = true;
      }
      if (nextWh && needsReencryption(nextWh, targetKeyId)) {
        const plain = decryptSecret(nextWh);
        nextWh = encryptSecret(plain);
        changed = true;
      }

      if (changed) {
        integrationsUpdated += 1;
        if (!dryRun) {
          await client.query(
            `UPDATE tenant_integrations
             SET credentials_encrypted = $1,
                 webhook_secret_encrypted = $2,
                 updated_at = NOW()
             WHERE id = $3`,
            [nextCreds, nextWh, row.id]
          );
        }
      }
    }

    const backupRows = await client.query<{
      id: string;
      payload_encrypted: string | null;
    }>(
      `SELECT id, payload_encrypted
       FROM workspace_backups
       FOR UPDATE`
    );

    for (const row of backupRows.rows) {
      if (row.payload_encrypted && needsReencryption(row.payload_encrypted, targetKeyId)) {
        const plain = decryptSecret(row.payload_encrypted);
        const nextPayload = encryptSecret(plain);
        backupsUpdated += 1;
        if (!dryRun) {
          await client.query(
            `UPDATE workspace_backups
             SET payload_encrypted = $1
             WHERE id = $2`,
            [nextPayload, row.id]
          );
        }
      }
    }

    if (dryRun) {
      await client.query('ROLLBACK');
    } else {
      await client.query('COMMIT');
    }

    console.log(
      JSON.stringify({
        ok: true,
        dryRun,
        targetKeyId,
        integrationsUpdated,
        backupsUpdated,
      })
    );
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error('Secret re-encryption failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
