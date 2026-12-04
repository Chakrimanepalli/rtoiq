# Data Processing Checklist (analyst, per merchant)

> Operational draft for the RTOIQ pilot. Not legal advice. Have it reviewed by a lawyer before relying on it. RTOIQ makes no claim of DPDP Act compliance or any certification.

## On receipt
- [ ] Merchant has received and accepted the data handling notice (date: ____).
- [ ] File saved only in `audit_tool/input/<merchant_id>/raw/` (git-ignored). Filename does not contain the brand name.
- [ ] Header checked for personal data columns (name, phone, email, address). If present: stop, delete the file, ask the merchant for a cleaned export, record in tracker.
- [ ] Raw file not opened in any online tool or AI chat.

## During analysis
- [ ] Column mapping saved in `audit_tool/input/<merchant_id>/mapping.yaml`.
- [ ] Validation report reviewed; every excluded row has a reason.
- [ ] Any cost assumption confirmed by the merchant in writing and stored in `assumptions.yaml`.
- [ ] `git status` shows no merchant files staged.

## Delivery
- [ ] Report contains no personal data and shows the observational disclaimer.
- [ ] Sent only to the merchant's named contact.
- [ ] Deletion date set in tracker: ____.

## Deletion
- [ ] Raw, normalised and working files deleted on ____ (including downloads folder and email attachments saved locally).
- [ ] Deletion confirmation sent.
