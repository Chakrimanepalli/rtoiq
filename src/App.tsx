import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  signOut,
  onAuthStateChanged,
  User,
} from 'firebase/auth';
import {
  doc,
  collection,
  query,
  where,
  onSnapshot,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  writeBatch,
  serverTimestamp,
} from 'firebase/firestore';
import {
  Search,
  Trash2,
  Plus,
  BarChart3,
  Users,
  MapPin,
  FileSpreadsheet,
  Bell,
  PanelLeftClose,
  PanelLeftOpen,
  Sun,
  Moon,
  Cloud,
  CloudOff,
  History,
  RotateCcw,
  Download,
  Upload,
  BookOpen,
  Webhook,
  Mail,
  UserCircle,
  LogOut,
  ShieldCheck,
} from 'lucide-react';
import {
  auth,
  db,
  getAppCheckHeaders,
  IS_PUBLIC_DEMO,
  hasFirebaseConfig,
  BLUEPRINT_CONSTRAINTS,
  clampString,
  sanitizeId,
} from './firebase';
import {
  SAMPLE_ORDERS_CSV,
  SHARED_CLUSTER_EXTENSION_CSV,
  SAMPLE_MESSY_DEMO_CSV,
} from './data/sampleOrders';
import {
  NormalizedOrder,
  CustomerRiskProfile,
  parseCsvToOrders,
  analyseOrders,
  isCancelledStatus,
  isCodPayment,
  isRtoStatus,
  MIN_PINCODE_SAMPLE,
  orderGmvValue,
} from './utils/riskEngine';
import {
  CanonicalOrderStatus,
  CanonicalPayMode,
  ImportPipelineResult,
  SlashDateFormat,
} from './utils/importPipeline';
import { runImportPipelineAsync } from './utils/workerClient';
import { ImportValidationModal } from './components/ImportValidationModal';
import {
  downloadScoredOrdersCsv,
  downloadCustomerRiskCsv,
  downloadRiskSummaryPdf,
  downloadSampleOrdersCsv,
  downloadPincodeBlocklistCsv,
  downloadWhatsappConfirmationQueueCsv,
  downloadAdSuppressionListCsv,
  downloadWorkspaceArchiveJson,
} from './utils/exportReports';
import { buildAlertsFromAnalysis } from './utils/datasetAlerts';
import {
  CustomerReviewModal,
  CustomerReviewRecord,
  ReviewDecision,
} from './components/CustomerReviewModal';
import { WeeklyRtoTrendChart } from './components/WeeklyRtoTrendChart';
import { FinCrimeEntityGraph } from './components/FinCrimeEntityGraph';
import { AnalystCohortMatrix } from './components/AnalystCohortMatrix';
import {
  LegalComplianceModal,
  LegalTab,
} from './components/LegalComplianceModal';
import { RegionalRiskHeatmap } from './components/RegionalRiskHeatmap';
import { OnboardingTutorialModal } from './components/OnboardingTutorialModal';
import {
  IntegrationEventItem,
  LiveConnectorsModal,
} from './components/LiveConnectorsModal';
import { SalesRevenueChart } from './components/SalesRevenueChart';
import {
  SalesOrderIntakePanel,
  SingleOrderDraft,
} from './components/SalesOrderIntakePanel';
import { SortableHeaderCell } from './components/SortableHeaderCell';
import { MarketKpiCommandCenter } from './components/MarketKpiCommandCenter';
import {
  computeSalesBreakdown,
  computeObservedRtoBands,
  getRtoRiskBand,
  selectHighestRiskZone,
  computeMarketPulseMetrics,
  DEFAULT_UNIT_ECONOMICS_CONFIG,
  generate10kBenchmarkOrders,
} from './utils/salesMetrics';
import {
  WORLD_CURRENCIES,
  CurrencyCode,
  getCurrencyConfig,
  formatMoney,
  maskAddress,
} from './utils/currency';
import {
  FIRESTORE_WRITE_BATCH_LIMIT,
  ImportHistoryEntry,
  clearWorkspaceStorage,
  computeCloudOrderDelta,
  loadImportHistory,
  loadWorkspaceDataset,
  loadWorkspaceProfile,
  loadWorkspaceReviews,
  purgeLegacySensitiveLocalStorage,
  recordImportHistoryEntry,
  saveWorkspaceDataset,
  saveWorkspaceProfile,
  saveWorkspaceReviews,
} from './utils/persistence';
import { canConfirmImport, canUploadOwnData, SIGN_IN_TO_UPLOAD_MESSAGE } from './utils/uploadAccess';
import { createSyncGate, fingerprint, retryAfterMs } from './utils/syncGate';
import {
  EmailDeliveryLogItem,
  TeamAndMailSettings,
} from './components/TeamAndMailSettings';
import {
  AlertMailConfig,
  DEFAULT_ALERT_MAIL_CONFIG,
  TeamMemberRecord,
  TeamRole,
  getRolePermissions,
  loadAlertMailConfig,
  loadWorkspaceTeam,
  normalizeRoleLower,
  resolveOperatorRole,
  saveAlertMailConfig,
  saveWorkspaceTeam,
} from './utils/teamAccess';
import Papa from 'papaparse';
import { AutomationPlaybooksPanel } from './components/AutomationPlaybooksPanel';
import { BackupRestorePanel } from './components/BackupRestorePanel';
import { ImportProgressModal, type ImportProgressState } from './components/ImportProgressModal';
import {
  createWorkspaceBackup,
  type WorkspaceBackupPayload,
  type WorkspaceBackupRecord,
} from './utils/backups';
import { sanitizeCsvRows } from './utils/exportSafe';
import { runBatchesWithRetry } from './utils/resilientBatches';
import {
  DEFAULT_PLAYBOOK_CONFIG,
  OperatorAuditEntry,
  PlaybookConfig,
  appendAuditEntry,
  clearAuditTrail,
  evaluatePlaybookImpact,
  loadAuditTrail,
  loadPlaybookConfig,
  loadStoreWorkspaces,
  registerStoreWorkspace,
  savePlaybookConfig,
} from './utils/workspaces';
import { AccountAuthModal } from './components/AccountAuthModal';
import { RtoiqLogo } from './components/RtoiqLogo';
import { LandingPage } from './components/LandingPage';
import { trackPublicPageView } from './utils/googleAnalytics';
import { LegalDocumentPage } from './components/LegalDocumentPage';
import {
  LEGAL_ROUTES,
  matchLegalRoute,
  type LegalRouteSlug,
} from './legal/constants';

type NavTab = 'overview' | 'customers' | 'pincode' | 'data' | 'rules';

export const MAX_UPLOAD_ROWS = 9999999;

interface UserProfileDoc {
  uid: string;
  email: string;
  displayName: string;
  storeName: string;
  theme: 'light' | 'dark';
  pushEnabled: boolean;
  highRiskThreshold: number;
  rtoAlertThreshold: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

interface RiskNotificationDoc {
  id: string;
  ownerId: string;
  title: string;
  message: string;
  severity: 'high' | 'medium' | 'low' | 'info';
  category: 'risk_spike' | 'rto_surge' | 'identity_cluster' | 'system';
  read: boolean;
  createdAt?: { seconds?: number } | string;
}

const DECISION_LABELS: Record<ReviewDecision, string> = {
  approved: 'Cleared',
  watchlist: 'Watchlist',
  cod_restricted: 'Prepaid Only',
  manual_verification: 'Hold for Call',
};

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    const saved = localStorage.getItem('rs_theme');
    return saved === 'dark' ? 'dark' : 'light';
  });
  const [currencyCode, setCurrencyCode] = useState<CurrencyCode>(() => {
    const saved = localStorage.getItem('rs_currency') as CurrencyCode | null;
    if (saved && WORLD_CURRENCIES.some((c) => c.code === saved)) {
      return saved;
    }
    return 'INR';
  });
  const [convertSampleRates, setConvertSampleRates] = useState<boolean>(() => {
    const saved = localStorage.getItem('rs_convert_sample');
    return saved === 'false' ? false : true;
  });
  const [piiMaskingEnabled, setPiiMaskingEnabled] = useState<boolean>(() => {
    return localStorage.getItem('rs_pii_mask') === 'true';
  });
  const [legalModalTab, setLegalModalTab] = useState<LegalTab | null>(null);
  const [legalRoute, setLegalRoute] = useState<LegalRouteSlug | null>(() => {
    if (typeof window === 'undefined') return null;
    return matchLegalRoute(window.location.pathname);
  });

  useEffect(() => {
    const handlePopState = () => {
      setLegalRoute(matchLegalRoute(window.location.pathname));
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const navigateLegalRoute = (path: LegalRouteSlug) => {
    setLegalModalTab(null);
    setLegalRoute(path);
    if (typeof window !== 'undefined' && window.location.pathname !== path) {
      window.history.pushState({ legalRoute: path }, '', path);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const exitLegalRoute = () => {
    setLegalRoute(null);
    if (typeof window !== 'undefined' && matchLegalRoute(window.location.pathname)) {
      window.history.pushState({}, '', '/');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const currencyCfg = useMemo(() => getCurrencyConfig(currencyCode), [currencyCode]);
  const formatCurrency = useMemo(
    () => (val: number) => formatMoney(val, currencyCode, convertSampleRates),
    [currencyCode, convertSampleRates]
  );

  const handleCurrencyChange = (nextCode: CurrencyCode) => {
    setCurrencyCode(nextCode);
    localStorage.setItem('rs_currency', nextCode);
  };

  const handleToggleConvertMode = () => {
    setConvertSampleRates((prev) => {
      const next = !prev;
      localStorage.setItem('rs_convert_sample', String(next));
      return next;
    });
  };

  const handleTogglePiiMasking = () => {
    setPiiMaskingEnabled((prev) => {
      const next = !prev;
      localStorage.setItem('rs_pii_mask', String(next));
      return next;
    });
  };

  const [user, setUser] = useState<User | null>(null);
  const [openWorkspaceSession, setOpenWorkspaceSession] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.sessionStorage.getItem('rtoiq_demo_session') === '1';
  });
  const [authReady, setAuthReady] = useState(false);
  const [isAccountModalOpen, setIsAccountModalOpen] = useState<boolean>(false);
  const [isLandingAuthOpen, setIsLandingAuthOpen] = useState<boolean>(false);
  const lastHydratedFirebaseUidRef = useRef<string | null>(null);
  const onFirebaseAuthUserRef = useRef<((currentUser: User | null) => void) | null>(null);
  const isAuthenticated = Boolean(user);
  const effectiveOwnerId = user?.uid || '';
  const canAccessWorkspace = isAuthenticated || openWorkspaceSession;
  const workspaceOwnerId = effectiveOwnerId || (openWorkspaceSession ? 'public_preview' : '');

  // Google Analytics: public (signed-out) pages only, and only once auth state
  // is known, so merchant workspace screens are never tracked.
  useEffect(() => {
    if (!authReady || typeof window === 'undefined') return;
    trackPublicPageView(!canAccessWorkspace, window.location.pathname);
  }, [authReady, canAccessWorkspace, legalRoute]);

  const [profile, setProfile] = useState<UserProfileDoc>(() => ({
    uid: '',
    email: '',
    displayName: 'Store Owner',
    storeName: 'UrbanLoom D2C',
    theme: localStorage.getItem('rs_theme') === 'dark' ? 'dark' : 'light',
    pushEnabled: true,
    highRiskThreshold: 50,
    rtoAlertThreshold: 20,
  }));

  const [localOrders, setLocalOrders] = useState<NormalizedOrder[]>([]);
  const [cloudOrders, setCloudOrders] = useState<NormalizedOrder[]>([]);
  const [hasLoadedCloudOrders, setHasLoadedCloudOrders] = useState(false);
  const [syncingBatch, setSyncingBatch] = useState(false);
  const [importProgress, setImportProgress] = useState<ImportProgressState | null>(null);
  const importCancelRef = useRef(false);
  const [backupsRefreshKey, setBackupsRefreshKey] = useState(0);
  const [isProcessingCsv, setIsProcessingCsv] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [datasetNotice, setDatasetNotice] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const workerReqCounterRef = useRef(0);

  const [reviewsMap, setReviewsMap] = useState<Record<string, CustomerReviewRecord>>({});
  const [importHistory, setImportHistory] = useState<ImportHistoryEntry[]>([]);
  const [notifications, setNotifications] = useState<RiskNotificationDoc[]>([]);
  const [browserPushPermission, setBrowserPushPermission] = useState<string>(
    typeof window !== 'undefined' && 'Notification' in window
      ? Notification.permission
      : 'unsupported'
  );

  const [riskFilter, setRiskFilter] = useState<'ALL' | 'High' | 'Medium' | 'Low'>('ALL');
  const [customerSmartView, setCustomerSmartView] = useState<
    'all' | 'unreviewed_high' | 'rings' | 'cod_restricted'
  >('all');
  const [pincodeSampleFilter, setPincodeSampleFilter] = useState<'ALL' | 'RELIABLE_30' | 'HIGH_RTO'>('ALL');
  const [customerSearch, setCustomerSearch] = useState('');
  const [orderSearch, setOrderSearch] = useState('');
  const [paymentFilter, setPaymentFilter] = useState<'ALL' | 'PREPAID' | 'COD'>('ALL');
  const [hasCustomLocalDataset, setHasCustomLocalDataset] = useState<boolean>(false);
  const [isDemoDatasetOnly, setIsDemoDatasetOnly] = useState(false);
  const [visibleCustomerLimit, setVisibleCustomerLimit] = useState(250);
  const [visibleOrderLimit, setVisibleOrderLimit] = useState(250);

  const [selectedCustomerForReview, setSelectedCustomerForReview] =
    useState<CustomerRiskProfile | null>(null);
  const [isIntakeModalOpen, setIsIntakeModalOpen] = useState(false);
  const [showOverviewIntake, setShowOverviewIntake] = useState(false);
  const [isTutorialOpen, setIsTutorialOpen] = useState<boolean>(false);

  const handleDismissTutorial = () => {
    setIsTutorialOpen(false);
    try {
      localStorage.setItem('rs_tutorial_seen', 'true');
    } catch {
      // Ignore storage errors
    }
  };

  const [isConnectorsModalOpen, setIsConnectorsModalOpen] = useState(false);

  const [activeTenantId, setActiveTenantId] = useState<string>('');
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string>('');
  const activeTenantIdRef = useRef<string>('');
  const activeWorkspaceIdRef = useRef<string>('');
  // Set from /api/auth/session. False until known, so we never fire a backup the plan would reject.
  const serverBackupsEnabledRef = useRef<boolean>(false);
  // Throttles /api/risk/sync-index so normal editing never hits the server rate limit.
  const syncGateRef = useRef(createSyncGate(60_000));
  const [userTenants, setUserTenants] = useState<
    Array<{ id: string; name: string; slug: string; role: string; requireMfa?: boolean }>
  >([]);
  const [tenantWorkspaces, setTenantWorkspaces] = useState<
    Array<{ id: string; tenantId: string; name: string; slug: string; currencyCode: string }>
  >([]);
  const [serverRole, setServerRole] = useState<string | null>(null);
  const [mfaRequiredByOrg, setMfaRequiredByOrg] = useState(false);
  const [mfaEnrolled, setMfaEnrolled] = useState(false);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [isAddingTenant, setIsAddingTenant] = useState(false);
  const [newTenantInput, setNewTenantInput] = useState('');
  const [tenantRetention, setTenantRetention] = useState({
    ordersDays: 90,
    auditDays: 90,
    webhooksDays: 30,
    backupsDays: 30,
  });
  const [retentionSaving, setRetentionSaving] = useState(false);
  const [retentionFeedback, setRetentionFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);
  const [dpdpExporting, setDpdpExporting] = useState(false);

  const openConnectorsIfAllowed = () => {
    setIsConnectorsModalOpen(true);
  };

  const [sseConnected, setSseConnected] = useState(false);
  const [integrationEvents, setIntegrationEvents] = useState<IntegrationEventItem[]>([]);
  const seenIntegrationEventIdsRef = useRef<Set<string>>(new Set());
  const latestBatchMergeRef = useRef<
    ((orders: NormalizedOrder[], label: string) => Promise<void>) | null
  >(null);

  const [teamMembers, setTeamMembers] = useState<TeamMemberRecord[]>([]);
  const [alertMailConfig, setAlertMailConfig] = useState<AlertMailConfig>(DEFAULT_ALERT_MAIL_CONFIG);
  const [mailStatusRefreshKey, setMailStatusRefreshKey] = useState(0);
  const [storeWorkspaces, setStoreWorkspaces] = useState<string[]>(['UrbanLoom D2C']);
  const [isAddingStore, setIsAddingStore] = useState(false);
  const [newStoreInput, setNewStoreInput] = useState('');
  const [playbookConfig, setPlaybookConfig] = useState<PlaybookConfig>(DEFAULT_PLAYBOOK_CONFIG);
  const [auditEntries, setAuditEntries] = useState<OperatorAuditEntry[]>([]);

  const [customerSort, setCustomerSort] = useState<{
    key: 'riskScore' | 'rtoProbability' | 'orders' | 'returns' | 'refundValue' | 'spend';
    dir: 'asc' | 'desc';
  }>({ key: 'riskScore', dir: 'desc' });

  const [pincodeSort, setPincodeSort] = useState<{
    key: 'rtoRate' | 'orders' | 'codOrders' | 'rtoOrders' | 'returnedOrders' | 'totalValue';
    dir: 'asc' | 'desc';
  }>({ key: 'rtoRate', dir: 'desc' });

  const [orderSort, setOrderSort] = useState<{
    key: 'orderId' | 'orderDate' | 'orderValue' | 'riskScore' | 'rtoProbability';
    dir: 'asc' | 'desc';
  }>({ key: 'orderDate', dir: 'desc' });

  const [pendingImport, setPendingImport] = useState<{
    fileName: string;
    rawText: string;
    slashDateFormat: SlashDateFormat;
    statusOverrides: Record<string, CanonicalOrderStatus>;
    paymentModeOverrides: Record<string, CanonicalPayMode>;
    columnOverrides: Record<string, string>;
    allowZeroValueOrders: boolean;
    result: ImportPipelineResult;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    purgeLegacySensitiveLocalStorage();
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    localStorage.setItem('rs_theme', theme);
  }, [theme]);

  useEffect(() => {
    // Only warn when the workspace holds the seller's own data, not the untouched sample.
    if (!hasCustomLocalDataset || isDemoDatasetOnly) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [hasCustomLocalDataset, isDemoDatasetOnly]);

  useEffect(() => {
    if (!auth) {
      setAuthReady(true);
      return;
    }
    const fallbackTimer = window.setTimeout(() => {
      setAuthReady(true);
    }, 2500);
    const unsub = onAuthStateChanged(
      auth,
      (currentUser) => {
        window.clearTimeout(fallbackTimer);
        setUser(currentUser);
        onFirebaseAuthUserRef.current?.(currentUser);
        setAuthReady(true);
      },
      () => {
        window.clearTimeout(fallbackTimer);
        setAuthReady(true);
      }
    );
    return () => {
      window.clearTimeout(fallbackTimer);
      unsub();
    };
  }, []);

  useEffect(() => {
    if (IS_PUBLIC_DEMO || !authReady || !user || !db) {
      setCloudOrders([]);
      setHasLoadedCloudOrders(false);
      return;
    }

    const userDocRef = doc(db, 'users', user.uid);
    const unsubProfile = onSnapshot(
      userDocRef,
      async (snap) => {
        if (snap.exists()) {
          const data = snap.data() as UserProfileDoc;
          setProfile(data);
          setStoreWorkspaces(registerStoreWorkspace(user.uid, data.storeName || 'UrbanLoom D2C'));
          if (data.theme === 'dark' || data.theme === 'light') {
            setTheme(data.theme);
          }
        } else {
          const initialDisplayName = clampString(
            user.displayName || user.email?.split('@')[0] || 'Store Owner',
            BLUEPRINT_CONSTRAINTS.MAX_DISPLAY_NAME_LENGTH,
            'Store Owner'
          );
          const initialEmail = clampString(
            user.email || 'seller@store.in',
            BLUEPRINT_CONSTRAINTS.MAX_EMAIL_LENGTH,
            'seller@store.in'
          );
          const initialProfile = {
            uid: sanitizeId(user.uid, BLUEPRINT_CONSTRAINTS.MAX_ID_LENGTH),
            email: initialEmail,
            displayName: initialDisplayName,
            storeName: 'UrbanLoom D2C',
            theme,
            pushEnabled: true,
            highRiskThreshold: 50,
            rtoAlertThreshold: 20,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          try {
            await setDoc(userDocRef, initialProfile);
          } catch (err) {
            console.error('Profile bootstrap error:', err);
            setUploadError('Could not initialize your cloud store profile. Local cache active.');
          }
        }
      },
      (err) => {
        console.error('Firestore profile listener error:', err);
        setUploadError('Cloud profile sync unavailable. Changes are saved locally in this browser.');
      }
    );

    const ordersQuery = query(
      collection(db, 'orders'),
      where('ownerId', '==', user.uid)
    );
    const unsubOrders = onSnapshot(
      ordersQuery,
      (snap) => {
        const docs: NormalizedOrder[] = [];
        snap.forEach((d) => {
          const data = d.data();
          docs.push({
            orderId: String(data.orderId || d.id),
            orderDate: String(data.orderDate || ''),
            customerId: String(data.customerId || ''),
            phone: String(data.phone || ''),
            address: String(data.address || ''),
            pincode: String(data.pincode || ''),
            paymentMode: String(data.paymentMode || 'PREPAID'),
            orderValue: Number(data.orderValue || 0),
            orderStatus: String(data.orderStatus || 'Delivered'),
            returnFlag: Boolean(data.returnFlag),
            refundFlag: Boolean(data.refundFlag),
            returnReason: String(data.returnReason || ''),
          });
        });
        docs.sort((a, b) => a.orderId.localeCompare(b.orderId));
        setCloudOrders(docs);
        setHasLoadedCloudOrders(true);
      },
      (err) => {
        console.error('Firestore orders listener error:', err);
        setUploadError('Unable to stream orders from Firestore. Working in local cache.');
      }
    );

    const reviewsQuery = query(
      collection(db, 'reviews'),
      where('ownerId', '==', user.uid)
    );
    const unsubReviews = onSnapshot(
      reviewsQuery,
      (snap) => {
        const nextMap: Record<string, CustomerReviewRecord> = {};
        snap.forEach((d) => {
          const data = d.data();
          nextMap[String(data.customerId)] = {
            reviewId: d.id,
            ownerId: String(data.ownerId),
            customerId: String(data.customerId),
            decision: (data.decision as ReviewDecision) || 'watchlist',
            notes: String(data.notes || ''),
            riskScoreAtReview: Number(data.riskScoreAtReview || 0),
            updatedAt: data.updatedAt,
          };
        });
        setReviewsMap(nextMap);
      },
      (err) => {
        console.error('Firestore reviews listener error:', err);
      }
    );

    const notifQuery = query(
      collection(db, 'notifications'),
      where('ownerId', '==', user.uid)
    );
    const unsubNotifs = onSnapshot(
      notifQuery,
      (snap) => {
        const list: RiskNotificationDoc[] = [];
        snap.forEach((d) => {
          const data = d.data();
          list.push({
            id: d.id,
            ownerId: String(data.ownerId),
            title: String(data.title || ''),
            message: String(data.message || ''),
            severity: (data.severity as RiskNotificationDoc['severity']) || 'info',
            category: (data.category as RiskNotificationDoc['category']) || 'system',
            read: Boolean(data.read),
            createdAt: data.createdAt,
          });
        });
        list.sort((a, b) => {
          const tA =
            typeof a.createdAt === 'object' && a.createdAt?.seconds
              ? a.createdAt.seconds
              : 0;
          const tB =
            typeof b.createdAt === 'object' && b.createdAt?.seconds
              ? b.createdAt.seconds
              : 0;
          return tB - tA;
        });
        setNotifications(list);
      },
      (err) => {
        console.error('Firestore notifications listener error:', err);
      }
    );

    const importsQuery = query(
      collection(db, 'imports'),
      where('ownerId', '==', user.uid)
    );
    const unsubImports = onSnapshot(
      importsQuery,
      (snap) => {
        const cloudImports: ImportHistoryEntry[] = [];
        snap.forEach((d) => {
          const data = d.data();
          cloudImports.push({
            importId: String(data.importId || d.id),
            qualityScore: Number(data.qualityScore ?? 100),
            version: 1,
            fileName: String(data.fileName || 'orders.csv'),
            importedAt: String(data.importedAt || ''),
            ownerId: String(data.ownerId || user.uid),
            storeName: String(data.storeName || 'UrbanLoom D2C'),
            rowsRead: Number(data.rowsRead || 0),
            rowsAccepted: Number(data.rowsAccepted || 0),
            rowsQuarantined: Number(data.rowsQuarantined || 0),
            duplicatesRemoved: Number(data.duplicatesRemoved || 0),
            conflictingDuplicates: Number(data.conflictingDuplicates || 0),
            repairedValueCount: Number(data.repairedValueCount || 0),
            quarantinedSample: [],
          });
        });
        cloudImports.sort((a, b) => b.importedAt.localeCompare(a.importedAt));
        setImportHistory(
          cloudImports.map((entry, idx) => ({
            ...entry,
            version: cloudImports.length - idx,
          }))
        );
      },
      (err) => {
        console.error('Firestore imports listener error:', err);
      }
    );

    const teamQuery = query(
      collection(db, 'team_members'),
      where('ownerId', '==', user.uid)
    );
    const unsubTeam = onSnapshot(
      teamQuery,
      (snap) => {
        const list: TeamMemberRecord[] = [];
        snap.forEach((d) => {
          const data = d.data();
          list.push({
            memberId: String(data.memberId || d.id),
            ownerId: String(data.ownerId || user.uid),
            email: String(data.email || ''),
            displayName: String(data.displayName || 'Team Member'),
            role: (data.role as Exclude<TeamRole, 'owner'>) || 'analyst',
            status: (data.status as TeamMemberRecord['status']) || 'active',
            emailAlertsOptIn: Boolean(data.emailAlertsOptIn),
            addedAt:
              typeof data.createdAt === 'string'
                ? data.createdAt
                : new Date().toISOString(),
          });
        });
        setTeamMembers(list);
      },
      (err) => {
        console.error('Firestore team_members listener error:', err);
      }
    );

    const mailCfgDocRef = doc(
      db,
      'mail_configs',
      sanitizeId(user.uid, BLUEPRINT_CONSTRAINTS.MAX_ID_LENGTH)
    );
    const unsubMailCfg = onSnapshot(
      mailCfgDocRef,
      (snap) => {
        if (snap.exists()) {
          const data = snap.data();
          setAlertMailConfig({
            emailAlertsEnabled: Boolean(data.emailAlertsEnabled),
            minSeverity:
              data.minSeverity === 'all' || data.minSeverity === 'medium'
                ? data.minSeverity
                : 'high',
            recipients: Array.isArray(data.recipients)
              ? data.recipients.filter((r): r is string => typeof r === 'string')
              : [],
          });
        } else {
          setAlertMailConfig(DEFAULT_ALERT_MAIL_CONFIG);
        }
      },
      (err) => {
        console.error('Firestore mail_configs listener error:', err);
      }
    );

    const playbookDocRef = doc(
      db,
      'playbook_configs',
      sanitizeId(user.uid, BLUEPRINT_CONSTRAINTS.MAX_ID_LENGTH)
    );
    const unsubPlaybooks = onSnapshot(
      playbookDocRef,
      (snap) => {
        if (snap.exists()) {
          const data = snap.data();
          setPlaybookConfig({
            autoVerifyHighCod: Boolean(data.autoVerifyHighCod),
            highCodVerifyAmount: Number(data.highCodVerifyAmount ?? 2500),
            autoHoldIdentityRings: Boolean(data.autoHoldIdentityRings),
            autoBlockHighRtoZones: Boolean(data.autoBlockHighRtoZones),
            autoEmailOnRtoSurge: Boolean(data.autoEmailOnRtoSurge),
          });
        } else {
          setPlaybookConfig(DEFAULT_PLAYBOOK_CONFIG);
        }
      },
      (err) => {
        console.error('Firestore playbook_configs listener error:', err);
      }
    );

    return () => {
      unsubProfile();
      unsubOrders();
      unsubReviews();
      unsubNotifs();
      unsubImports();
      unsubTeam();
      unsubMailCfg();
      unsubPlaybooks();
    };
  }, [authReady, user]);

  const activeRawOrders = useMemo(() => {
    if (user && !IS_PUBLIC_DEMO && db) {
      if (syncingBatch || hasCustomLocalDataset) {
        return localOrders;
      }
      if (hasLoadedCloudOrders) {
        return cloudOrders;
      }
    }
    return localOrders;
  }, [user, syncingBatch, hasCustomLocalDataset, localOrders, hasLoadedCloudOrders, cloudOrders]);

  const analysis = useMemo(
    () =>
      analyseOrders(activeRawOrders, {
        highRiskThreshold: profile.highRiskThreshold || 50,
      }),
    [activeRawOrders, profile.highRiskThreshold]
  );

  const operatorSession = useMemo(
    () =>
      resolveOperatorRole({
        serverRole,
        members: teamMembers,
        signedInEmail: user?.email || null,
        displayName: user?.displayName || profile.displayName,
        ownerEmail: profile.email,
      }),
    [serverRole, teamMembers, user?.email, user?.displayName, profile.displayName, profile.email]
  );

  const rolePermissions = useMemo(
    () => getRolePermissions(operatorSession.role),
    [operatorSession.role]
  );

  const getApiAuthHeaders = async (
    tenantOverride?: string,
    workspaceOverride?: string
  ): Promise<Record<string, string>> => {
    if (!user || IS_PUBLIC_DEMO) return {};
    try {
      const [token, appCheckHeaders] = await Promise.all([
        user.getIdToken(),
        getAppCheckHeaders(),
      ]);
      if (!token) return {};
      const headers: Record<string, string> = {
        Authorization: `Bearer ${token}`,
        ...appCheckHeaders,
      };
      const tId = tenantOverride ?? activeTenantIdRef.current;
      const wId = workspaceOverride ?? activeWorkspaceIdRef.current;
      if (tId) headers['X-Tenant-Id'] = tId;
      if (wId) headers['X-Workspace-Id'] = wId;
      return headers;
    } catch {
      return {};
    }
  };

  const bootstrapServerSession = async (
    targetUser: User | null,
    requestedTenantId?: string,
    requestedWorkspaceId?: string
  ) => {
    if (!targetUser || IS_PUBLIC_DEMO) {
      activeTenantIdRef.current = '';
      activeWorkspaceIdRef.current = '';
      setActiveTenantId('');
      setActiveWorkspaceId('');
      setUserTenants([]);
      setTenantWorkspaces([]);
      setServerRole(null);
      setMfaRequiredByOrg(false);
      setMfaEnrolled(false);
      setSessionError(null);
      return;
    }

    try {
      const [token, appCheckHeaders] = await Promise.all([
        targetUser.getIdToken(),
        getAppCheckHeaders(),
      ]);
      if (!token) return;
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        ...appCheckHeaders,
      };
      const tId = requestedTenantId ?? activeTenantIdRef.current;
      const wId = requestedWorkspaceId ?? activeWorkspaceIdRef.current;
      if (tId) headers['X-Tenant-Id'] = tId;
      if (wId) headers['X-Workspace-Id'] = wId;

      const resp = await fetch('/api/auth/session', {
        method: 'POST',
        headers,
      });
      const data = (await resp.json().catch(() => ({}))) as {
        error?: string;
        code?: string;
        role?: string;
        user?: { mfaEnrolled?: boolean; emailVerified?: boolean; dpdpConsentVersion?: string };
        tenant?: {
          id: string;
          name: string;
          slug: string;
          requireMfa?: boolean;
          retentionDaysOrders?: number;
          retentionDaysAudit?: number;
          retentionDaysWebhooks?: number;
          retentionDaysBackups?: number;
        };
        workspace?: { id: string; tenantId: string; name: string; slug: string; currencyCode: string };
        workspaces?: Array<{ id: string; tenantId: string; name: string; slug: string; currencyCode: string }>;
        tenants?: Array<{ id: string; name: string; slug: string; role: string; requireMfa?: boolean }>;
        entitlements?: { planId?: string };
        serverBackupsEnabled?: boolean;
      };

      if (!resp.ok) {
        setSessionError(data.error || 'Unable to establish authenticated workspace session.');
        if (data.code === 'MFA_REQUIRED') {
          setMfaRequiredByOrg(true);
        }
        return;
      }

      setSessionError(null);
      serverBackupsEnabledRef.current = data.serverBackupsEnabled === true;
      const resolvedTenantId = data.tenant?.id || '';
      const wsList = Array.isArray(data.workspaces) ? data.workspaces : [];
      const resolvedWorkspace =
        (requestedWorkspaceId ? wsList.find((w) => w.id === requestedWorkspaceId) : undefined) ||
        data.workspace ||
        wsList[0];
      const resolvedWorkspaceId = resolvedWorkspace?.id || '';

      activeTenantIdRef.current = resolvedTenantId;
      activeWorkspaceIdRef.current = resolvedWorkspaceId;
      setActiveTenantId(resolvedTenantId);
      setActiveWorkspaceId(resolvedWorkspaceId);
      setUserTenants(Array.isArray(data.tenants) ? data.tenants : []);
      setTenantWorkspaces(wsList);
      if (wsList.length > 0) {
        setStoreWorkspaces(wsList.map((w) => w.name));
      }
      setServerRole(data.role || null);
      setMfaRequiredByOrg(Boolean(data.tenant?.requireMfa));
      setMfaEnrolled(Boolean(data.user?.mfaEnrolled));
      if (data.tenant) {
        setTenantRetention({
          ordersDays: Number(data.tenant.retentionDaysOrders ?? 90),
          auditDays: Number(data.tenant.retentionDaysAudit ?? 90),
          webhooksDays: Number(data.tenant.retentionDaysWebhooks ?? 30),
          backupsDays: Number(data.tenant.retentionDaysBackups ?? 30),
        });
      }

      if (resolvedWorkspace?.name) {
        setProfile((prev) => ({ ...prev, storeName: resolvedWorkspace.name }));
      }

      const scopedHeaders: Record<string, string> = { Authorization: `Bearer ${token}` };
      if (resolvedTenantId) scopedHeaders['X-Tenant-Id'] = resolvedTenantId;
      if (resolvedWorkspaceId) scopedHeaders['X-Workspace-Id'] = resolvedWorkspaceId;

      const [teamRes, auditRes] = await Promise.all([
        fetch('/api/team/members', { headers: scopedHeaders }).catch(() => null),
        fetch('/api/audit', { headers: scopedHeaders }).catch(() => null),
      ]);

      if (teamRes?.ok) {
        const teamData = (await teamRes.json().catch(() => ({}))) as {
          members?: Array<{
            id: string;
            email: string;
            displayName: string;
            role: string;
            status: string;
            emailAlertsOptIn: boolean;
            joinedAt: string;
          }>;
        };
        if (Array.isArray(teamData.members)) {
          setTeamMembers(
            teamData.members.map((m) => ({
              memberId: m.id,
              ownerId: resolvedTenantId,
              email: m.email,
              displayName: m.displayName,
              role: normalizeRoleLower(m.role),
              status:
                m.status === 'REVOKED'
                  ? 'revoked'
                  : m.status === 'INVITED'
                  ? 'invited'
                  : 'active',
              emailAlertsOptIn: Boolean(m.emailAlertsOptIn),
              addedAt: m.joinedAt || new Date().toISOString(),
            }))
          );
        }
      }

      if (auditRes?.ok) {
        const auditData = (await auditRes.json().catch(() => ({}))) as {
          logs?: Array<{
            id: string;
            createdAt: string;
            actorLabel: string;
            actorRole: string;
            action: string;
            detail: string;
          }>;
        };
        if (Array.isArray(auditData.logs) && auditData.logs.length > 0) {
          setAuditEntries(
            auditData.logs.map((l) => ({
              auditId: l.id,
              timestamp: l.createdAt,
              actor: l.actorLabel,
              role: l.actorRole,
              action: l.action,
              detail: l.detail,
            }))
          );
        }
      }
    } catch {
      // Backend session bootstrap is non-blocking when running standalone static preview
    }
  };

  const logWorkspaceAudit = (action: string, detail: string) => {
    const activeOwnerId = workspaceOwnerId;
    const next = appendAuditEntry(activeOwnerId, profile.storeName, {
      actor: operatorSession.operatorName,
      role: rolePermissions.label,
      action,
      detail,
    });
    setAuditEntries(next);
  };

  useEffect(() => {
    if (typeof window === 'undefined' || IS_PUBLIC_DEMO || !user || !activeTenantId) return;
    const gate = syncGateRef.current;
    let retryTimer: number | undefined;
    const runSync = async (): Promise<void> => {
      try {
        const compactOrders = activeRawOrders.slice(0, 15000).map((o) => ({
          orderId: o.orderId,
          orderDate: o.orderDate,
          customerId: o.customerId,
          phone: o.phone,
          address: o.address,
          pincode: o.pincode,
          paymentMode: isCodPayment(o.paymentMode) ? 'COD' : 'PREPAID',
          orderValue: orderGmvValue(o),
          orderStatus: isRtoStatus(o.orderStatus)
            ? 'RTO'
            : isCancelledStatus(o.orderStatus)
            ? 'Cancelled'
            : o.returnFlag
            ? 'Returned'
            : 'Delivered',
          returnFlag: o.returnFlag,
          refundFlag: o.refundFlag,
          returnReason: o.returnReason,
        }));
        const body = JSON.stringify({ orders: compactOrders });
        const syncKey = `${activeTenantId}:${activeWorkspaceId}:${fingerprint(body)}`;
        // Server already has exactly this data: nothing to send.
        if (!gate.needsSync(syncKey)) return;
        const waitMs = gate.msUntilAllowed(Date.now());
        if (waitMs > 0) {
          retryTimer = window.setTimeout(() => void runSync(), waitMs);
          return;
        }
        const authHeaders = await getApiAuthHeaders();
        if (!authHeaders.Authorization) return;
        gate.markAttempt(Date.now());
        const res = await fetch('/api/risk/sync-index', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders },
          body,
        });
        if (res.status === 429) {
          const backoffMs = retryAfterMs(res.headers.get('Retry-After'));
          gate.backoff(Date.now(), backoffMs);
          retryTimer = window.setTimeout(() => void runSync(), backoffMs);
          return;
        }
        if (res.ok) gate.markSynced(syncKey);
      } catch {
        // Non-blocking sync when server is restarting
      }
    };
    // Debounce edits; never earlier than the gate allows.
    const timer = window.setTimeout(
      () => void runSync(),
      Math.max(450, gate.msUntilAllowed(Date.now()))
    );
    return () => {
      window.clearTimeout(timer);
      if (retryTimer !== undefined) window.clearTimeout(retryTimer);
    };
  }, [activeRawOrders, user, activeTenantId, activeWorkspaceId]);

  const salesMetrics = useMemo(
    () => computeSalesBreakdown(analysis.orders, analysis.summary),
    [analysis]
  );

  const marketPulse = useMemo(
    () =>
      computeMarketPulseMetrics(
        analysis.orders,
        analysis.customers,
        analysis.pincodes,
        analysis.summary,
        DEFAULT_UNIT_ECONOMICS_CONFIG
      ),
    [analysis]
  );

  const [showDeepDiveCharts, setShowDeepDiveCharts] = useState(false);
  const [showProfitSimulator, setShowProfitSimulator] = useState(false);
  const [showSharedGraph, setShowSharedGraph] = useState(false);
  const [showZoneMap, setShowZoneMap] = useState(false);
  const [showDataIntake, setShowDataIntake] = useState(false);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [overviewTableMode, setOverviewTableMode] = useState<'buyers' | 'transactions' | 'zones'>('buyers');
  const [orderStatusFilter, setOrderStatusFilter] = useState<
    'ALL' | 'Delivered' | 'Returned' | 'RTO' | 'Cancelled'
  >('ALL');
  const [orderDateWindow, setOrderDateWindow] = useState<'all' | '30d' | '7d'>('all');

  // Power BI Executive Report Interactive Slicers (Cross-Filtering)
  const [biDateSlicer, setBiDateSlicer] = useState<'all' | '30d' | '7d'>('all');
  const [biPaySlicer, setBiPaySlicer] = useState<'ALL' | 'PREPAID' | 'COD'>('ALL');
  const [biRiskSlicer, setBiRiskSlicer] = useState<'ALL' | 'High' | 'Medium' | 'Low'>('ALL');
  const [biZoneSlicer, setBiZoneSlicer] = useState<string>('ALL');
  const [biOutcomeSlicer, setBiOutcomeSlicer] = useState<
    'ALL' | 'Delivered' | 'Returned' | 'RTO' | 'Cancelled' | 'Refunded'
  >('ALL');

  const hasActiveBiSlicer =
    biDateSlicer !== 'all' ||
    biPaySlicer !== 'ALL' ||
    biRiskSlicer !== 'ALL' ||
    biZoneSlicer !== 'ALL' ||
    biOutcomeSlicer !== 'ALL';

  const resetBiSlicers = () => {
    setBiDateSlicer('all');
    setBiPaySlicer('ALL');
    setBiRiskSlicer('ALL');
    setBiZoneSlicer('ALL');
    setBiOutcomeSlicer('ALL');
  };

  const rtoBandStats = useMemo(
    () => computeObservedRtoBands(analysis.orders),
    [analysis.orders]
  );

  const highestRiskZoneSelection = useMemo(
    () => selectHighestRiskZone(analysis.pincodes, 30),
    [analysis.pincodes]
  );

  const nextOrderIdSuggestion = useMemo(
    () => `ORD${String(activeRawOrders.length + 1).padStart(4, '0')}`,
    [activeRawOrders.length]
  );

  const sortedPincodes = useMemo(() => {
    const filtered = analysis.pincodes.filter((p) => {
      if (pincodeSampleFilter === 'RELIABLE_30' && p.orders < 30) return false;
      if (
        pincodeSampleFilter === 'HIGH_RTO' &&
        p.rtoRate * 100 < (profile.rtoAlertThreshold || 20)
      ) {
        return false;
      }
      return true;
    });
    const dirMult = pincodeSort.dir === 'asc' ? 1 : -1;
    return [...filtered].sort((a, b) => {
      if (pincodeSort.key === 'rtoRate' && pincodeSort.dir === 'desc') {
        const aRel = a.orders >= 30 ? 1 : 0;
        const bRel = b.orders >= 30 ? 1 : 0;
        if (aRel !== bRel) return bRel - aRel;
      }
      const valA = a[pincodeSort.key];
      const valB = b[pincodeSort.key];
      return (valA - valB) * dirMult;
    });
  }, [analysis.pincodes, pincodeSort, pincodeSampleFilter, profile.rtoAlertThreshold]);

  const playbookImpact = useMemo(
    () =>
      evaluatePlaybookImpact(
        analysis.orders,
        analysis.customers,
        analysis.pincodes,
        playbookConfig,
        profile.rtoAlertThreshold || 20
      ),
    [analysis.orders, analysis.customers, analysis.pincodes, playbookConfig, profile.rtoAlertThreshold]
  );

  const filteredCustomers = useMemo(() => {
    const list = analysis.customers.filter((c) => {
      if (riskFilter !== 'ALL' && c.riskLevel !== riskFilter) return false;
      if (customerSmartView === 'unreviewed_high') {
        if (c.riskLevel !== 'High' || Boolean(reviewsMap[c.customerId])) return false;
      } else if (customerSmartView === 'rings') {
        if (c.sharedPhoneAccounts.length === 0 && c.sharedAddressAccounts.length === 0) {
          return false;
        }
      } else if (customerSmartView === 'cod_restricted') {
        if (reviewsMap[c.customerId]?.decision !== 'cod_restricted') return false;
      }
      if (customerSearch.trim() !== '') {
        const q = customerSearch.trim().toLowerCase();
        const matchId = c.customerId.toLowerCase().includes(q);
        const matchReason = c.riskReasons.toLowerCase().includes(q);
        const matchPhone = c.phones.some((p) => p.includes(q));
        const matchAddr = c.addresses.some((a) => a.includes(q));
        if (!matchId && !matchReason && !matchPhone && !matchAddr) return false;
      }
      return true;
    });

    const dirMult = customerSort.dir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      const valA = a[customerSort.key];
      const valB = b[customerSort.key];
      return (valA - valB) * dirMult;
    });
  }, [analysis.customers, riskFilter, customerSmartView, reviewsMap, customerSearch, customerSort]);

  const maxOrderDateTs = useMemo(() => {
    let maxTs = 0;
    for (const o of analysis.orders) {
      if (!o.orderDate) continue;
      const ts = Date.parse(`${o.orderDate.slice(0, 10)}T00:00:00Z`);
      if (Number.isFinite(ts) && ts > maxTs) maxTs = ts;
    }
    return maxTs;
  }, [analysis.orders]);

  const filteredOrders = useMemo(() => {
    const cutoffTs =
      orderDateWindow === '7d' && maxOrderDateTs > 0
        ? maxOrderDateTs - 6 * 86400000
        : orderDateWindow === '30d' && maxOrderDateTs > 0
        ? maxOrderDateTs - 29 * 86400000
        : -Infinity;

    const list = analysis.orders.filter((o) => {
      if (paymentFilter !== 'ALL') {
        if (paymentFilter === 'COD' && !isCodPayment(o.paymentMode)) return false;
        if (paymentFilter === 'PREPAID' && isCodPayment(o.paymentMode)) return false;
      }
      if (orderStatusFilter !== 'ALL') {
        const st = o.orderStatus.trim().toLowerCase();
        if (orderStatusFilter === 'Delivered' && st !== 'delivered') return false;
        if (orderStatusFilter === 'Returned' && st !== 'returned' && !o.returnFlag) return false;
        if (orderStatusFilter === 'RTO' && st !== 'rto') return false;
        if (orderStatusFilter === 'Cancelled' && st !== 'cancelled') return false;
      }
      if (cutoffTs > -Infinity && o.orderDate) {
        const ts = Date.parse(`${o.orderDate.slice(0, 10)}T00:00:00Z`);
        if (Number.isFinite(ts) && ts < cutoffTs) return false;
      }
      if (orderSearch.trim() !== '') {
        const q = orderSearch.trim().toLowerCase();
        if (
          !o.orderId.toLowerCase().includes(q) &&
          !o.customerId.toLowerCase().includes(q) &&
          !o.pincode.toLowerCase().includes(q) &&
          !o.orderStatus.toLowerCase().includes(q)
        ) {
          return false;
        }
      }
      return true;
    });

    const dirMult = orderSort.dir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      if (orderSort.key === 'orderId' || orderSort.key === 'orderDate') {
        return a[orderSort.key].localeCompare(b[orderSort.key]) * dirMult;
      }
      const valA = a[orderSort.key] ?? 0;
      const valB = b[orderSort.key] ?? 0;
      return (valA - valB) * dirMult;
    });
  }, [
    analysis.orders,
    paymentFilter,
    orderStatusFilter,
    orderDateWindow,
    maxOrderDateTs,
    orderSearch,
    orderSort,
  ]);

  const filteredLedgerTotals = useMemo(() => {
    let gross = 0;
    let netInflow = 0;
    let lossOutflow = 0;
    for (const o of filteredOrders) {
      const val = orderGmvValue(o);
      gross += val;
      const isRto = isRtoStatus(o.orderStatus);
      const isCanc = !isRto && !o.returnFlag && isCancelledStatus(o.orderStatus);
      const isRet = !isRto && (o.returnFlag || (!isCanc && o.refundFlag));
      if (isRto || isRet || isCanc) {
        lossOutflow += val;
      } else {
        netInflow += val;
      }
    }
    return {
      gross: Number(gross.toFixed(2)),
      netInflow: Number(netInflow.toFixed(2)),
      lossOutflow: Number(lossOutflow.toFixed(2)),
    };
  }, [filteredOrders]);

  const biAnalysis = useMemo(() => {
    if (!hasActiveBiSlicer) return analysis;
    const cutoffTs =
      biDateSlicer === '7d' && maxOrderDateTs > 0
        ? maxOrderDateTs - 6 * 86400000
        : biDateSlicer === '30d' && maxOrderDateTs > 0
        ? maxOrderDateTs - 29 * 86400000
        : -Infinity;

    const slicedOrders = analysis.orders.filter((o) => {
      if (biPaySlicer !== 'ALL') {
        if (biPaySlicer === 'COD' && !isCodPayment(o.paymentMode)) return false;
        if (biPaySlicer === 'PREPAID' && isCodPayment(o.paymentMode)) return false;
      }
      if (biRiskSlicer !== 'ALL' && o.riskLevel !== biRiskSlicer) return false;
      if (biZoneSlicer !== 'ALL' && o.pincode !== biZoneSlicer) return false;
      if (biOutcomeSlicer !== 'ALL') {
        const st = o.orderStatus.trim().toLowerCase();
        if (biOutcomeSlicer === 'Delivered' && st !== 'delivered') return false;
        if (biOutcomeSlicer === 'Returned' && st !== 'returned' && !o.returnFlag) return false;
        if (biOutcomeSlicer === 'RTO' && st !== 'rto') return false;
        if (biOutcomeSlicer === 'Cancelled' && st !== 'cancelled') return false;
        if (biOutcomeSlicer === 'Refunded' && !o.refundFlag) return false;
      }
      if (cutoffTs > -Infinity && o.orderDate) {
        const ts = Date.parse(`${o.orderDate.slice(0, 10)}T00:00:00Z`);
        if (Number.isFinite(ts) && ts < cutoffTs) return false;
      }
      return true;
    });

    return analyseOrders(slicedOrders, {
      highRiskThreshold: profile.highRiskThreshold || 50,
    });
  }, [
    hasActiveBiSlicer,
    analysis,
    biDateSlicer,
    biPaySlicer,
    biRiskSlicer,
    biZoneSlicer,
    biOutcomeSlicer,
    maxOrderDateTs,
    profile.highRiskThreshold,
  ]);

  const biSalesMetrics = useMemo(
    () =>
      hasActiveBiSlicer
        ? computeSalesBreakdown(biAnalysis.orders, biAnalysis.summary)
        : salesMetrics,
    [hasActiveBiSlicer, biAnalysis, salesMetrics]
  );

  const biMarketPulse = useMemo(
    () =>
      hasActiveBiSlicer
        ? computeMarketPulseMetrics(
            biAnalysis.orders,
            biAnalysis.customers,
            biAnalysis.pincodes,
            biAnalysis.summary,
            DEFAULT_UNIT_ECONOMICS_CONFIG
          )
        : marketPulse,
    [hasActiveBiSlicer, biAnalysis, marketPulse]
  );

  const unreadNotificationsCount = useMemo(
    () => notifications.filter((n) => !n.read).length,
    [notifications]
  );

  const dispatchEmailForAlert = async (params: {
    title: string;
    message: string;
    severity: 'high' | 'medium' | 'low' | 'info';
    category: string;
    recipientsOverride?: string[];
  }): Promise<EmailDeliveryLogItem | null> => {
    const recipients = params.recipientsOverride ?? alertMailConfig.recipients;
    if (!recipients || recipients.length === 0) return null;
    try {
      const authHeaders = await getApiAuthHeaders();
      const resp = await fetch('/api/alerts/email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          recipients,
          subject: `[${profile.storeName}] ${params.title}`,
          title: params.title,
          message: params.message,
          severity: params.severity,
          category: params.category,
          storeName: profile.storeName,
          triggeredBy: `${operatorSession.operatorName} (${rolePermissions.label})`,
          metricsSummary: {
            totalOrders: analysis.summary.totalOrders,
            highRiskCustomers: analysis.summary.highRiskCustomers,
            rtoOrders: analysis.summary.rtoOrders,
            atRiskValueText: formatCurrency(
              salesMetrics.lostToRto + salesMetrics.lostToReturns
            ),
          },
        }),
      });
      setMailStatusRefreshKey((prev) => prev + 1);
      if (!resp.ok) return null;
      const data = (await resp.json()) as { delivery?: EmailDeliveryLogItem };
      return data.delivery ?? null;
    } catch {
      return null;
    }
  };

  const shouldAutoSendMail = (severity: 'high' | 'medium' | 'low' | 'info') => {
    if (!alertMailConfig.emailAlertsEnabled || alertMailConfig.recipients.length === 0) {
      return false;
    }
    if (alertMailConfig.minSeverity === 'all') return true;
    if (alertMailConfig.minSeverity === 'medium') {
      return severity === 'high' || severity === 'medium';
    }
    return severity === 'high';
  };

  const triggerRiskAlert = async (params: {
    title: string;
    message: string;
    severity: 'high' | 'medium' | 'low' | 'info';
    category: 'risk_spike' | 'rto_surge' | 'identity_cluster' | 'system';
    skipAutoMail?: boolean;
  }) => {
    const cleanTitle = clampString(
      params.title,
      BLUEPRINT_CONSTRAINTS.MAX_NOTIFICATION_TITLE_LENGTH
    );
    const cleanMessage = clampString(
      params.message,
      BLUEPRINT_CONSTRAINTS.MAX_NOTIFICATION_MESSAGE_LENGTH
    );

    setStatusBanner(`${cleanTitle}: ${cleanMessage}`);
    setTimeout(() => {
      setStatusBanner((prev) =>
        prev === `${cleanTitle}: ${cleanMessage}` ? null : prev
      );
    }, 6000);

    if (
      profile.pushEnabled &&
      typeof window !== 'undefined' &&
      'Notification' in window &&
      Notification.permission === 'granted'
    ) {
      try {
        new Notification(cleanTitle, {
          body: cleanMessage,
        });
      } catch {
        // Ignore browser notification restrictions inside sandboxed iframes
      }
    }

    if (user && !IS_PUBLIC_DEMO && db) {
      const notifId = sanitizeId(`notif_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
      try {
        await ensureUserProfileDoc(user);
        await setDoc(doc(db, 'notifications', notifId), {
          ownerId: user.uid,
          title: cleanTitle,
          message: cleanMessage,
          severity: params.severity,
          category: params.category,
          read: false,
          createdAt: serverTimestamp(),
        });
      } catch (err) {
        console.error('Firestore notification write failed:', err);
      }
    } else {
      setNotifications((prev) => [
        {
          id: `local_${Date.now()}`,
          ownerId: 'demo',
          title: cleanTitle,
          message: cleanMessage,
          severity: params.severity,
          category: params.category,
          read: false,
          createdAt: new Date().toISOString(),
        },
        ...prev,
      ]);
    }

    if (!params.skipAutoMail && shouldAutoSendMail(params.severity)) {
      await dispatchEmailForAlert({
        title: cleanTitle,
        message: cleanMessage,
        severity: params.severity,
        category: params.category,
      });
    }
  };

  const requestBrowserPushPermission = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setBrowserPushPermission('unsupported');
      await triggerRiskAlert({
        title: 'Alert feed active',
        message: 'Workspace notifications are active for this session.',
        severity: 'info',
        category: 'system',
      });
      return;
    }
    try {
      const perm = await Notification.requestPermission();
      setBrowserPushPermission(perm);
      await triggerRiskAlert({
        title: 'Notification test dispatched',
        message:
          perm === 'granted'
            ? 'Browser push and Firestore alert stream are active.'
            : 'Workspace alert feed is active.',
        severity: 'info',
        category: 'system',
      });
    } catch {
      await triggerRiskAlert({
        title: 'Workspace alert feed active',
        message: 'New risk events will appear in the Rules & Alerts tab.',
        severity: 'info',
        category: 'system',
      });
    }
  };

  const ensureUserProfileDoc = async (currentUser: User): Promise<void> => {
    if (IS_PUBLIC_DEMO || !db) return;
    const userDocRef = doc(db, 'users', currentUser.uid);
    const snap = await getDoc(userDocRef);
    if (!snap.exists()) {
      await setDoc(userDocRef, {
        uid: sanitizeId(currentUser.uid, BLUEPRINT_CONSTRAINTS.MAX_ID_LENGTH),
        email: clampString(
          currentUser.email || 'seller@store.in',
          BLUEPRINT_CONSTRAINTS.MAX_EMAIL_LENGTH,
          'seller@store.in'
        ),
        displayName: clampString(
          profile.displayName || currentUser.displayName || currentUser.email?.split('@')[0] || 'Store Owner',
          BLUEPRINT_CONSTRAINTS.MAX_DISPLAY_NAME_LENGTH,
          'Store Owner'
        ),
        storeName: clampString(
          profile.storeName || 'UrbanLoom D2C',
          BLUEPRINT_CONSTRAINTS.MAX_STORE_NAME_LENGTH,
          'UrbanLoom D2C'
        ),
        theme,
        pushEnabled: Boolean(profile.pushEnabled),
        highRiskThreshold: Math.min(90, Math.max(25, Number(profile.highRiskThreshold || 50))),
        rtoAlertThreshold: Math.min(80, Math.max(5, Number(profile.rtoAlertThreshold || 20))),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  };

  const resetInMemoryWorkspaceState = () => {
    setRiskFilter('ALL');
    setCustomerSearch('');
    setOrderSearch('');
    setPaymentFilter('ALL');
    setLocalOrders([]);
    setCloudOrders([]);
    setHasLoadedCloudOrders(false);
    setHasCustomLocalDataset(false);
    setIsDemoDatasetOnly(false);
    setReviewsMap({});
    setImportHistory([]);
    setNotifications([]);
    setTeamMembers([]);
    setAlertMailConfig(DEFAULT_ALERT_MAIL_CONFIG);
    setPlaybookConfig(DEFAULT_PLAYBOOK_CONFIG);
    setAuditEntries([]);
    setPendingImport(null);
    setIsIntakeModalOpen(false);
    setSelectedCustomerForReview(null);
    setUploadError(null);
    setDatasetNotice(null);
  };

  const hydrateGoogleWorkspace = (currentUser: User | null) => {
    resetInMemoryWorkspaceState();
    if (!currentUser) {
      setProfile({
        uid: '',
        email: '',
        displayName: 'Store Owner',
        storeName: 'UrbanLoom D2C',
        theme,
        pushEnabled: true,
        highRiskThreshold: 50,
        rtoAlertThreshold: 20,
      });
      setStoreWorkspaces(['UrbanLoom D2C']);
      setStatusBanner(null);
      void bootstrapServerSession(null);
      return;
    }

    const uid = currentUser.uid;
    const savedProf = loadWorkspaceProfile(uid);
    const resolvedStore = savedProf?.storeName || 'UrbanLoom D2C';
    const nextProf: UserProfileDoc = {
      uid,
      email: currentUser.email || '',
      displayName:
        savedProf?.displayName ||
        currentUser.displayName ||
        currentUser.email?.split('@')[0] ||
        'Store Owner',
      storeName: resolvedStore,
      theme,
      pushEnabled: savedProf?.pushEnabled ?? true,
      highRiskThreshold: savedProf?.highRiskThreshold ?? 50,
      rtoAlertThreshold: savedProf?.rtoAlertThreshold ?? 20,
    };
    setProfile(nextProf);
    setStoreWorkspaces(loadStoreWorkspaces(uid, resolvedStore));
    setAuditEntries(loadAuditTrail(uid, resolvedStore));

    if (IS_PUBLIC_DEMO || !db) {
      const loaded = loadWorkspaceDataset(uid, resolvedStore, { skipDemo: true });
      const nextOrders = loaded && loaded.orders.length > 0 ? loaded.orders : [];
      setLocalOrders(nextOrders);
      setHasCustomLocalDataset(nextOrders.length > 0);
      setIsDemoDatasetOnly(Boolean(loaded?.isDemoOnly));
      setReviewsMap(loadWorkspaceReviews(uid, resolvedStore));
      setImportHistory(loadImportHistory(uid, resolvedStore));
      setTeamMembers(loadWorkspaceTeam(uid, resolvedStore));
      setAlertMailConfig(loadAlertMailConfig(uid, resolvedStore));
      setPlaybookConfig(loadPlaybookConfig(uid, resolvedStore));
      setNotifications(
        nextOrders.length > 0
          ? buildAlertsFromAnalysis(
              analyseOrders(nextOrders, { highRiskThreshold: nextProf.highRiskThreshold }),
              formatCurrency,
              currencyCfg.postalLabel,
              nextProf.rtoAlertThreshold
            )
          : []
      );
    }

    void bootstrapServerSession(currentUser);
    setBackupsRefreshKey((k) => k + 1);
    setIsAccountModalOpen(false);
    setStatusBanner(
      `Signed in as ${currentUser.email || uid}.`
    );
  };

  const enterOpenWorkspace = () => {
    const previewUid = 'public_preview';
    if (typeof window !== 'undefined') {
      window.sessionStorage.setItem('rtoiq_demo_session', '1');
    }
    const savedProf = loadWorkspaceProfile(previewUid);
    const resolvedStore = savedProf?.storeName || 'UrbanLoom D2C';
    const nextProf: UserProfileDoc = {
      uid: previewUid,
      email: 'preview@rtoiq.com',
      displayName: savedProf?.displayName || 'Store Operator',
      storeName: resolvedStore,
      theme,
      pushEnabled: savedProf?.pushEnabled ?? true,
      highRiskThreshold: savedProf?.highRiskThreshold ?? 50,
      rtoAlertThreshold: savedProf?.rtoAlertThreshold ?? 20,
    };
    setProfile(nextProf);
    setStoreWorkspaces(loadStoreWorkspaces(previewUid, resolvedStore));
    setAuditEntries(loadAuditTrail(previewUid, resolvedStore));
    const loaded = loadWorkspaceDataset(previewUid, resolvedStore, { skipDemo: false });
    const seedOrders =
      loaded && loaded.orders.length > 0
        ? loaded.orders
        : parseCsvToOrders(SAMPLE_ORDERS_CSV);
    setLocalOrders(seedOrders);
    setHasCustomLocalDataset(seedOrders.length > 0);
    setIsDemoDatasetOnly(Boolean(loaded ? loaded.isDemoOnly : true));
    setReviewsMap(loadWorkspaceReviews(previewUid, resolvedStore));
    setImportHistory(loadImportHistory(previewUid, resolvedStore));
    setTeamMembers(loadWorkspaceTeam(previewUid, resolvedStore));
    setAlertMailConfig(loadAlertMailConfig(previewUid, resolvedStore));
    setPlaybookConfig(loadPlaybookConfig(previewUid, resolvedStore));
    setNotifications(
      seedOrders.length > 0
        ? buildAlertsFromAnalysis(
            analyseOrders(seedOrders, { highRiskThreshold: nextProf.highRiskThreshold }),
            formatCurrency,
            currencyCfg.postalLabel,
            nextProf.rtoAlertThreshold
          )
        : []
    );
    setOpenWorkspaceSession(true);
    setIsLandingAuthOpen(false);
    setStatusBanner(
      'Live workspace ready — sample D2C order ledger loaded. Explore the dashboard now; sign in to upload your own CSV.'
    );
  };

  useEffect(() => {
    if (openWorkspaceSession && !user && localOrders.length === 0) {
      enterOpenWorkspace();
    }
  }, []);

  const handleSignOut = async () => {
    lastHydratedFirebaseUidRef.current = null;
    setIsAccountModalOpen(false);
    if (typeof window !== 'undefined') {
      window.sessionStorage.removeItem('rtoiq_demo_session');
    }
    setOpenWorkspaceSession(false);
    hydrateGoogleWorkspace(null);
    if (!auth) return;
    try {
      await signOut(auth);
    } catch (err) {
      console.error('Sign-out error:', err);
    }
  };

  onFirebaseAuthUserRef.current = (currentUser) => {
    if (currentUser) {
      setIsAccountModalOpen(false);
      if (lastHydratedFirebaseUidRef.current !== currentUser.uid) {
        lastHydratedFirebaseUidRef.current = currentUser.uid;
        hydrateGoogleWorkspace(currentUser);
      }
    } else if (lastHydratedFirebaseUidRef.current !== null) {
      lastHydratedFirebaseUidRef.current = null;
      hydrateGoogleWorkspace(null);
    }
  };

  const buildCurrentBackupPayload = (): WorkspaceBackupPayload => {
    const activeOwnerId = workspaceOwnerId;
    return {
      ownerId: activeOwnerId,
      storeName: profile.storeName,
      orders: activeRawOrders,
      reviews: reviewsMap,
      notifications,
      importHistory,
      teamMembers,
      alertMailConfig,
      playbookConfig,
      profile: {
        displayName: profile.displayName,
        storeName: profile.storeName,
        pushEnabled: profile.pushEnabled,
        highRiskThreshold: profile.highRiskThreshold,
        rtoAlertThreshold: profile.rtoAlertThreshold,
      },
    };
  };

  const commitOrderChunk = async (uid: string, chunk: Array<{
    orderId: string;
    orderDate: string;
    customerId: string;
    phone: string;
    address: string;
    pincode: string;
    paymentMode: string;
    orderValue: number;
    orderStatus: string;
    returnFlag: boolean;
    refundFlag: boolean;
    returnReason: string;
  }>) => {
    const createBatch = writeBatch(db);
    for (const ord of chunk) {
      const docId = sanitizeId(
        `${uid.slice(0, 16)}_${ord.orderId}`,
        BLUEPRINT_CONSTRAINTS.MAX_ID_LENGTH
      );
      if (!docId) continue;
      createBatch.set(doc(db, 'orders', docId), {
        ownerId: uid,
        orderId: ord.orderId,
        orderDate: ord.orderDate,
        customerId: ord.customerId,
        phone: ord.phone,
        address: ord.address,
        pincode: ord.pincode,
        paymentMode: ord.paymentMode,
        orderValue: ord.orderValue,
        orderStatus: ord.orderStatus,
        returnFlag: ord.returnFlag,
        refundFlag: ord.refundFlag,
        returnReason: ord.returnReason,
        createdAt: serverTimestamp(),
      });
    }
    await createBatch.commit();
  };

  const retryFailedImportRows = async () => {
    if (!user || !importProgress || IS_PUBLIC_DEMO || !db) return;
    const items = importProgress.failed.flatMap(
      (f) =>
        f.items as Array<{
          orderId: string;
          orderDate: string;
          customerId: string;
          phone: string;
          address: string;
          pincode: string;
          paymentMode: string;
          orderValue: number;
          orderStatus: string;
          returnFlag: boolean;
          refundFlag: boolean;
          returnReason: string;
        }>
    );
    importCancelRef.current = false;
    setImportProgress({
      ...importProgress,
      retrying: true,
      startedAt: Date.now(),
      failed: [],
    });
    const result = await runBatchesWithRetry(
      items,
      (chunk) => commitOrderChunk(user.uid, chunk),
      {
        batchSize: FIRESTORE_WRITE_BATCH_LIMIT,
        isCancelled: () => importCancelRef.current,
        onProgress: (progress) =>
          setImportProgress((prev) => (prev ? { ...prev, progress } : null)),
      }
    );
    setImportProgress((prev) =>
      prev
        ? {
            ...prev,
            retrying: false,
            phase: result.cancelled ? 'cancelled' : 'done',
            failed: result.failed,
          }
        : null
    );
  };

  const downloadFailedImportRows = () => {
    if (!importProgress) return;
    const rows = importProgress.failed.flatMap((f) =>
      (f.items as Record<string, unknown>[]).map((row) => ({
        ...row,
        error: f.error,
      }))
    );
    const csv = Papa.unparse(sanitizeCsvRows(rows));
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'failed_import_rows.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const syncOrdersToFirestore = async (
    ordersToSync: NormalizedOrder[],
    options?: { skipPreImportBackup?: boolean }
  ) => {
    if (IS_PUBLIC_DEMO || !db || !user) return;
    setSyncingBatch(true);
    setUploadError(null);
    importCancelRef.current = false;
    setImportProgress({
      phase: 'backup',
      startedAt: Date.now(),
      failed: [],
      progress: {
        done: 0,
        total: ordersToSync.length,
        batch: 0,
        batches: 0,
        failedRows: 0,
        attempt: 0,
      },
    });
    try {
      await ensureUserProfileDoc(user);

      if (
        !options?.skipPreImportBackup &&
        activeRawOrders.length > 0 &&
        serverBackupsEnabledRef.current
      ) {
        try {
          const authHeaders = await getApiAuthHeaders();
          await createWorkspaceBackup({
            backupType: 'pre_import',
            ownerId: user.uid,
            storeName: profile.storeName,
            payload: buildCurrentBackupPayload(),
            authHeaders,
          });
          setBackupsRefreshKey((k) => k + 1);
        } catch (backupErr) {
          console.warn('Pre-import safety backup skipped:', backupErr);
        }
      }

      // Read server snapshot for delta computation so unchanged orders consume 0 writes.
      const existingSnap = await getDocs(
        query(collection(db, 'orders'), where('ownerId', '==', user.uid))
      );
      const existingDocsByOrderId = new Map<string, (typeof existingSnap.docs)[number]>();
      const existingOrders: NormalizedOrder[] = [];
      existingSnap.forEach((d) => {
        const data = d.data();
        const orderId = String(data.orderId || d.id);
        existingDocsByOrderId.set(orderId, d);
        existingOrders.push({
          orderId,
          orderDate: String(data.orderDate || ''),
          customerId: String(data.customerId || ''),
          phone: String(data.phone || ''),
          address: String(data.address || ''),
          pincode: String(data.pincode || ''),
          paymentMode: String(data.paymentMode || 'PREPAID'),
          orderValue: Number(data.orderValue || 0),
          orderStatus: String(data.orderStatus || 'Delivered'),
          returnFlag: Boolean(data.returnFlag),
          refundFlag: Boolean(data.refundFlag),
          returnReason: String(data.returnReason || ''),
        });
      });

      const delta = computeCloudOrderDelta(user.uid, ordersToSync, existingOrders);

      // Step 1: Delete removed orders and orders whose immutable fields changed
      const deleteIds = [
        ...delta.toDeleteOrderIds,
        ...delta.toRecreate.map((o) => o.orderId),
      ];
      if (deleteIds.length > 0) {
        for (let i = 0; i < deleteIds.length; i += FIRESTORE_WRITE_BATCH_LIMIT) {
          const delBatch = writeBatch(db);
          let hasDelOps = false;
          for (const ordId of deleteIds.slice(i, i + FIRESTORE_WRITE_BATCH_LIMIT)) {
            const existingDoc = existingDocsByOrderId.get(ordId);
            if (existingDoc) {
              delBatch.delete(existingDoc.ref);
              hasDelOps = true;
            }
          }
          if (hasDelOps) await delBatch.commit();
        }
      }

      // Step 2: Create net-new and recreated orders in retried batches with live progress telemetry
      const createPayloads = [...delta.toCreate, ...delta.toRecreate];
      if (createPayloads.length > 0) {
        const batchResult = await runBatchesWithRetry(
          createPayloads,
          (chunk) => commitOrderChunk(user.uid, chunk),
          {
            batchSize: FIRESTORE_WRITE_BATCH_LIMIT,
            isCancelled: () => importCancelRef.current,
            onProgress: (progress) =>
              setImportProgress((prev) =>
                prev ? { ...prev, phase: 'saving', progress } : null
              ),
          }
        );
        setImportProgress((prev) =>
          prev
            ? {
                ...prev,
                phase: batchResult.cancelled ? 'cancelled' : 'done',
                failed: batchResult.failed,
              }
            : null
        );
      } else {
        setImportProgress(null);
      }

      // Step 3: Patch mutable status/flag changes without deleting documents
      for (let i = 0; i < delta.toUpdateMutable.length; i += FIRESTORE_WRITE_BATCH_LIMIT) {
        const updateBatch = writeBatch(db);
        let hasUpdOps = false;
        for (const ord of delta.toUpdateMutable.slice(i, i + FIRESTORE_WRITE_BATCH_LIMIT)) {
          const existingDoc = existingDocsByOrderId.get(ord.orderId);
          if (!existingDoc) continue;
          updateBatch.update(existingDoc.ref, {
            orderStatus: ord.orderStatus,
            returnFlag: ord.returnFlag,
            refundFlag: ord.refundFlag,
            returnReason: ord.returnReason,
          });
          hasUpdOps = true;
        }
        if (hasUpdOps) await updateBatch.commit();
      }

      const tempAnalysis = analyseOrders(ordersToSync, {
        highRiskThreshold: profile.highRiskThreshold,
      });
      const skipNote =
        delta.skipped.length > 0
          ? ` ${delta.skipped.length} row(s) skipped (missing required fields or the per-account cloud limit).`
          : '';
      setHasCustomLocalDataset(false);
      await triggerRiskAlert({
        title: `Delta Cloud Sync Complete (${delta.totalOps} ops, ${delta.unchangedCount} unchanged)`,
        message: `${ordersToSync.length.toLocaleString()} orders analyzed · ${tempAnalysis.summary.highRiskCustomers} high-risk accounts, ${formatCurrency(tempAnalysis.summary.refundValue)} refunded value.${skipNote}`,
        severity: tempAnalysis.summary.highRiskCustomers > 0 ? 'high' : 'info',
        category: 'risk_spike',
      });
    } catch (err) {
      console.error('Firestore order sync failed:', err);
      setImportProgress(null);
      setUploadError(
        'Saved locally, but cloud sync failed. Check Google authentication / Firestore rules and retry.'
      );
    } finally {
      setSyncingBatch(false);
    }
  };

  const handleRestoreBackupPayload = async (record: WorkspaceBackupRecord) => {
    if (!requireSignedInToUpload()) return;
    const activeOwnerId = workspaceOwnerId;
    const restoredPayload = record.payload;
    const restoredOrders = Array.isArray(restoredPayload.orders) ? restoredPayload.orders : [];
    const restoredReviews =
      restoredPayload.reviews && typeof restoredPayload.reviews === 'object'
        ? (restoredPayload.reviews as Record<string, CustomerReviewRecord>)
        : {};
    const nextStoreName = String(restoredPayload.storeName || profile.storeName || 'UrbanLoom D2C');
    setStoreWorkspaces(registerStoreWorkspace(activeOwnerId, nextStoreName));

    setRiskFilter('ALL');
    setCustomerSearch('');
    setOrderSearch('');
    setPaymentFilter('ALL');
    setHasCustomLocalDataset(restoredOrders.length > 0);
    setIsDemoDatasetOnly(false);
    setLocalOrders(restoredOrders);
    saveWorkspaceDataset(activeOwnerId, nextStoreName, restoredOrders, undefined, {
      isDemoOnly: false,
    });

    setReviewsMap(restoredReviews);
    saveWorkspaceReviews(activeOwnerId, nextStoreName, restoredReviews);

    if (Array.isArray(restoredPayload.notifications)) {
      setNotifications(restoredPayload.notifications as RiskNotificationDoc[]);
    }
    if (Array.isArray(restoredPayload.importHistory)) {
      setImportHistory(restoredPayload.importHistory);
    }
    if (Array.isArray(restoredPayload.teamMembers)) {
      setTeamMembers(restoredPayload.teamMembers);
      saveWorkspaceTeam(activeOwnerId, nextStoreName, restoredPayload.teamMembers);
    }
    if (restoredPayload.alertMailConfig) {
      setAlertMailConfig(restoredPayload.alertMailConfig);
      saveAlertMailConfig(activeOwnerId, nextStoreName, restoredPayload.alertMailConfig);
    }
    if (restoredPayload.playbookConfig) {
      setPlaybookConfig(restoredPayload.playbookConfig);
      savePlaybookConfig(activeOwnerId, nextStoreName, restoredPayload.playbookConfig);
    }
    if (restoredPayload.profile) {
      const nextProf: UserProfileDoc = {
        ...profile,
        displayName: restoredPayload.profile.displayName || profile.displayName,
        storeName: restoredPayload.profile.storeName || nextStoreName,
        pushEnabled: restoredPayload.profile.pushEnabled ?? profile.pushEnabled,
        highRiskThreshold:
          restoredPayload.profile.highRiskThreshold ?? profile.highRiskThreshold,
        rtoAlertThreshold:
          restoredPayload.profile.rtoAlertThreshold ?? profile.rtoAlertThreshold,
      };
      setProfile(nextProf);
      saveWorkspaceProfile(activeOwnerId, nextProf);
    }

    logWorkspaceAudit(
      'Backup Restored',
      `Restored ${restoredOrders.length.toLocaleString()} orders from snapshot ${record.id}`
    );
    setBackupsRefreshKey((k) => k + 1);
    setStatusBanner(
      `Restored backup (${restoredOrders.length.toLocaleString()} orders, ${Object.keys(restoredReviews).length} customer reviews).`
    );

    if (user && !IS_PUBLIC_DEMO && db) {
      await syncOrdersToFirestore(restoredOrders, { skipPreImportBackup: true });
      try {
        await ensureUserProfileDoc(user);
        if (restoredPayload.profile) {
          await updateDoc(doc(db, 'users', user.uid), {
            displayName: clampString(
              restoredPayload.profile.displayName || profile.displayName,
              BLUEPRINT_CONSTRAINTS.MAX_DISPLAY_NAME_LENGTH,
              'Store Owner'
            ),
            storeName: clampString(
              restoredPayload.profile.storeName || nextStoreName,
              BLUEPRINT_CONSTRAINTS.MAX_STORE_NAME_LENGTH,
              'UrbanLoom D2C'
            ),
            theme,
            pushEnabled: Boolean(restoredPayload.profile.pushEnabled ?? profile.pushEnabled),
            highRiskThreshold: Math.min(
              90,
              Math.max(25, Number(restoredPayload.profile.highRiskThreshold ?? profile.highRiskThreshold))
            ),
            rtoAlertThreshold: Math.min(
              80,
              Math.max(5, Number(restoredPayload.profile.rtoAlertThreshold ?? profile.rtoAlertThreshold))
            ),
            updatedAt: serverTimestamp(),
          });
        }
        const cfgId = sanitizeId(user.uid, BLUEPRINT_CONSTRAINTS.MAX_ID_LENGTH);
        if (restoredPayload.alertMailConfig) {
          await setDoc(doc(db, 'mail_configs', cfgId), {
            ownerId: user.uid,
            emailAlertsEnabled: Boolean(restoredPayload.alertMailConfig.emailAlertsEnabled),
            minSeverity: restoredPayload.alertMailConfig.minSeverity || 'high',
            recipients: (restoredPayload.alertMailConfig.recipients || []).slice(0, 20),
            updatedAt: serverTimestamp(),
          });
        }
        if (restoredPayload.playbookConfig) {
          await setDoc(doc(db, 'playbook_configs', cfgId), {
            ownerId: user.uid,
            autoVerifyHighCod: Boolean(restoredPayload.playbookConfig.autoVerifyHighCod),
            highCodVerifyAmount: Math.min(
              1_000_000,
              Math.max(0, Number(restoredPayload.playbookConfig.highCodVerifyAmount || 0))
            ),
            autoHoldIdentityRings: Boolean(restoredPayload.playbookConfig.autoHoldIdentityRings),
            autoBlockHighRtoZones: Boolean(restoredPayload.playbookConfig.autoBlockHighRtoZones),
            autoEmailOnRtoSurge: Boolean(restoredPayload.playbookConfig.autoEmailOnRtoSurge),
            updatedAt: serverTimestamp(),
          });
        }
      } catch (err) {
        console.error('Firestore restored config sync error:', err);
      }
    }
  };

  /** Only signed-in accounts may bring in their own order data. */
  const requireSignedInToUpload = (): boolean => {
    if (canUploadOwnData(user)) return true;
    setUploadError(SIGN_IN_TO_UPLOAD_MESSAGE);
    setIsIntakeModalOpen(false);
    setIsAccountModalOpen(true);
    return false;
  };

  /** Ask for sign-in before the browser file picker opens, not after a file is chosen. */
  const openCsvFilePicker = () => {
    if (!requireSignedInToUpload()) return;
    fileInputRef.current?.click();
  };

  const processCsvFile = async (file: File) => {
    if (!requireSignedInToUpload()) return;
    setUploadError(null);
    setIsProcessingCsv(true);
    const reqId = ++workerReqCounterRef.current;
    try {
      const text = await file.text();
      const pipelineRes = await runImportPipelineAsync(
        text,
        {
          slashDateFormat: 'dd/mm/yyyy',
          baselineOrders: activeRawOrders,
        },
        file.name
      );
      if (workerReqCounterRef.current !== reqId) return;

      setPendingImport({
        fileName: file.name,
        rawText: text,
        slashDateFormat: 'dd/mm/yyyy',
        statusOverrides: {},
        paymentModeOverrides: {},
        columnOverrides: {},
        allowZeroValueOrders: false,
        result: pipelineRes,
      });
    } catch (err) {
      if (workerReqCounterRef.current !== reqId) return;
      const baseMsg =
        err instanceof Error ? err.message : 'Failed to parse CSV file.';
      setUploadError(`${baseMsg} Previous data was kept.`);
    } finally {
      if (workerReqCounterRef.current === reqId) {
        setIsProcessingCsv(false);
      }
    }
  };

  const handleLoadMessyDemoCsv = async () => {
    setUploadError(null);
    setIsIntakeModalOpen(false);
    setIsProcessingCsv(true);
    const reqId = ++workerReqCounterRef.current;
    const demoName = 'messy_d2c_export_demo.csv';
    try {
      const pipelineRes = await runImportPipelineAsync(
        SAMPLE_MESSY_DEMO_CSV,
        {
          slashDateFormat: 'dd/mm/yyyy',
          baselineOrders: activeRawOrders,
        },
        demoName
      );
      if (workerReqCounterRef.current !== reqId) return;
      setPendingImport({
        fileName: demoName,
        rawText: SAMPLE_MESSY_DEMO_CSV,
        slashDateFormat: 'dd/mm/yyyy',
        statusOverrides: {},
        paymentModeOverrides: {},
        columnOverrides: {},
        allowZeroValueOrders: false,
        result: pipelineRes,
      });
    } catch (err) {
      if (workerReqCounterRef.current !== reqId) return;
      setUploadError(
        err instanceof Error ? err.message : 'Failed to load messy CSV demo.'
      );
    } finally {
      if (workerReqCounterRef.current === reqId) {
        setIsProcessingCsv(false);
      }
    }
  };

  const handleCsvFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await processCsvFile(file);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleUpdatePendingImportOptions = async (
    nextSlashFormat: SlashDateFormat,
    nextStatusOverrides: Record<string, CanonicalOrderStatus>,
    nextPaymentOverrides: Record<string, CanonicalPayMode>,
    nextColumnOverrides: Record<string, string> = pendingImport?.columnOverrides || {},
    nextAllowZeroValue: boolean = pendingImport?.allowZeroValueOrders ?? false
  ) => {
    if (!pendingImport) return;
    const snapshot = pendingImport;
    const reqId = ++workerReqCounterRef.current;
    setIsProcessingCsv(true);
    try {
      const updatedRes = await runImportPipelineAsync(
        snapshot.rawText,
        {
          slashDateFormat: nextSlashFormat,
          statusOverrides: nextStatusOverrides,
          paymentModeOverrides: nextPaymentOverrides,
          columnOverrides: nextColumnOverrides,
          allowZeroValueOrders: nextAllowZeroValue,
          baselineOrders: activeRawOrders,
        },
        snapshot.fileName
      );
      if (workerReqCounterRef.current !== reqId) return;
      setPendingImport((prev) =>
        prev
          ? {
              ...prev,
              slashDateFormat: nextSlashFormat,
              statusOverrides: nextStatusOverrides,
              paymentModeOverrides: nextPaymentOverrides,
              columnOverrides: nextColumnOverrides,
              allowZeroValueOrders: nextAllowZeroValue,
              result: updatedRes,
            }
          : null
      );
    } catch (err) {
      if (workerReqCounterRef.current !== reqId) return;
      setUploadError(
        err instanceof Error ? err.message : 'Failed to re-evaluate CSV options.'
      );
    } finally {
      if (workerReqCounterRef.current === reqId) {
        setIsProcessingCsv(false);
      }
    }
  };

  const handleConfirmPendingImport = async () => {
    if (!pendingImport) return;
    if (!canConfirmImport(user, pendingImport.rawText === SAMPLE_MESSY_DEMO_CSV)) {
      setPendingImport(null);
      setUploadError(SIGN_IN_TO_UPLOAD_MESSAGE);
      setIsAccountModalOpen(true);
      return;
    }
    if (!rolePermissions.canMutateOrders) {
      setUploadError(
        `Action blocked for ${rolePermissions.label}. Switch to Risk Analyst, Admin, or Owner in Settings to import orders.`
      );
      setPendingImport(null);
      return;
    }
    const { fileName, result } = pendingImport;
    const parsed = result.cleanRows;
    if (parsed.length === 0) {
      setUploadError(
        'Uploaded CSV contains 0 valid rows after validation. Previous data was kept.'
      );
      setPendingImport(null);
      return;
    }

    const finalOrders = parsed;

    const activeOwnerId = workspaceOwnerId;
    if (activeRawOrders.length > 0 && serverBackupsEnabledRef.current) {
      try {
        const authHeaders = await getApiAuthHeaders();
        await createWorkspaceBackup({
          backupType: 'pre_import',
          ownerId: activeOwnerId,
          storeName: profile.storeName,
          payload: buildCurrentBackupPayload(),
          authHeaders,
        });
        setBackupsRefreshKey((k) => k + 1);
      } catch {
        // Non-blocking safety backup
      }
    }
    setRiskFilter('ALL');
    setCustomerSearch('');
    setOrderSearch('');
    setPaymentFilter('ALL');
    setReviewsMap({});
    saveWorkspaceReviews(activeOwnerId, profile.storeName, {});
    const isMessyDemo = fileName === 'messy_d2c_export_demo.csv';
    const nextIsDemoOnly = isMessyDemo && (activeRawOrders.length === 0 || isDemoDatasetOnly);
    setHasCustomLocalDataset(true);
    setIsDemoDatasetOnly(nextIsDemoOnly);
    setVisibleCustomerLimit(250);
    setVisibleOrderLimit(250);
    setLocalOrders(finalOrders);
    saveWorkspaceDataset(
      activeOwnerId,
      profile.storeName,
      finalOrders,
      result.report.datasetFingerprint,
      { isDemoOnly: nextIsDemoOnly }
    );
    const savedHistoryEntry = recordImportHistoryEntry(activeOwnerId, profile.storeName, {
      fileName,
      datasetFingerprint: result.report.datasetFingerprint,
      qualityScore: result.intelligence?.qualityScorecard.overallScore,
      rowsRead: result.report.rowsRead,
      rowsAccepted: finalOrders.length,
      rowsQuarantined: result.report.rowsQuarantined,
      duplicatesRemoved: result.report.duplicatesRemoved,
      conflictingDuplicates: result.report.conflictingDuplicates,
      repairedValueCount: result.report.repairedValueCount,
      quarantinedSample: result.quarantinedRows,
    });
    setImportHistory(loadImportHistory(activeOwnerId, profile.storeName));
    logWorkspaceAudit(
      'CSV Import Completed',
      `${fileName}: ${finalOrders.length} imported, ${result.report.rowsQuarantined} skipped`
    );
    setPendingImport(null);

    if (user && !IS_PUBLIC_DEMO && db) {
      try {
        await ensureUserProfileDoc(user);
        const cloudImportId = sanitizeId(
          `${user.uid.slice(0, 12)}_${savedHistoryEntry.importId}`,
          BLUEPRINT_CONSTRAINTS.MAX_ID_LENGTH
        );
        if (cloudImportId) {
          await setDoc(doc(db, 'imports', cloudImportId), {
            ownerId: user.uid,
            importId: sanitizeId(savedHistoryEntry.importId, 64),
            fileName: clampString(savedHistoryEntry.fileName, 160, 'orders.csv'),
            storeName: clampString(savedHistoryEntry.storeName, 100, 'UrbanLoom D2C'),
            importedAt: clampString(savedHistoryEntry.importedAt, 40, new Date().toISOString()),
            rowsRead: savedHistoryEntry.rowsRead,
            rowsAccepted: savedHistoryEntry.rowsAccepted,
            rowsQuarantined: savedHistoryEntry.rowsQuarantined,
            duplicatesRemoved: savedHistoryEntry.duplicatesRemoved,
            conflictingDuplicates: savedHistoryEntry.conflictingDuplicates,
            repairedValueCount: savedHistoryEntry.repairedValueCount,
            qualityScore: Math.min(100, Math.max(0, Number(savedHistoryEntry.qualityScore ?? 100))),
            createdAt: serverTimestamp(),
          });
        }
      } catch (err) {
        console.error('Firestore import audit sync error:', err);
      }
    }
    if (result.report.conflictingDuplicates > 0) {
      setDatasetNotice(
        `${result.report.conflictingDuplicates} order ids had two different valid rows. The earliest valid row is in the totals. Review those conflicts before treating the figures as final.`
      );
    } else if (result.report.highValueExclusionCount > 0) {
      const capLabel =
        currencyCode === 'INR' ? '₹1 crore' : formatCurrency(10_000_000);
      setDatasetNotice(
        `${result.report.highValueExclusionCount} orders above ${capLabel} are included in sales at their original amount.`
      );
    } else {
      setDatasetNotice(null);
    }

    const nextRes = analyseOrders(finalOrders, {
      highRiskThreshold: profile.highRiskThreshold,
    });
    const freshAlerts = buildAlertsFromAnalysis(
      nextRes,
      formatCurrency,
      currencyCfg.postalLabel,
      profile.rtoAlertThreshold
    );
    setNotifications(freshAlerts);

    if (user && !IS_PUBLIC_DEMO && db) {
      await syncOrdersToFirestore(finalOrders, { skipPreImportBackup: true });
    } else {
      await triggerRiskAlert({
        title: `Imported ${finalOrders.length.toLocaleString()} rows from ${fileName}`,
        message: `${nextRes.summary.highRiskCustomers} high-risk buyers, ${(nextRes.summary.returnRate * 100).toFixed(1)}% return rate (${result.report.duplicatesRemoved} duplicates removed, ${result.report.conflictingDuplicates} conflicts kept as the earliest valid row, ${result.report.rowsQuarantined} skipped).`,
        severity: nextRes.summary.highRiskCustomers > 0 ? 'high' : 'info',
        category: 'risk_spike',
      });
    }
  };

  const handleLoadSampleDataset = async (includeSharedCluster: boolean) => {
    setUploadError(null);
    setDatasetNotice(null);
    const activeOwnerId = workspaceOwnerId;
    const combinedCsv = includeSharedCluster
      ? `${SAMPLE_ORDERS_CSV}\n${SHARED_CLUSTER_EXTENSION_CSV.split('\n').slice(1).join('\n')}`
      : SAMPLE_ORDERS_CSV;
    const parsed = parseCsvToOrders(combinedCsv);
    const demoIds = new Set(parsed.map((o) => o.orderId));
    const finalOrders =
      activeRawOrders.length > 0
        ? [...parsed, ...activeRawOrders.filter((o) => !demoIds.has(o.orderId))]
        : parsed;

    const nextIsDemoOnly = activeRawOrders.length === 0 || isDemoDatasetOnly;
    setRiskFilter('ALL');
    setCustomerSearch('');
    setOrderSearch('');
    setPaymentFilter('ALL');
    setHasCustomLocalDataset(true);
    setIsDemoDatasetOnly(nextIsDemoOnly);
    setVisibleCustomerLimit(250);
    setVisibleOrderLimit(250);
    setLocalOrders(finalOrders);
    saveWorkspaceDataset(activeOwnerId, profile.storeName, finalOrders, undefined, {
      isDemoOnly: nextIsDemoOnly,
    });

    const nextRes = analyseOrders(finalOrders, {
      highRiskThreshold: profile.highRiskThreshold,
    });
    setNotifications(
      buildAlertsFromAnalysis(
        nextRes,
        formatCurrency,
        currencyCfg.postalLabel,
        profile.rtoAlertThreshold
      )
    );

    if (user && !IS_PUBLIC_DEMO && db) {
      await syncOrdersToFirestore(finalOrders);
    } else {
      await triggerRiskAlert({
        title: includeSharedCluster
          ? `Added 73-order demo dataset (with shared phone/address ring)`
          : `Added 70-order sample demo dataset`,
        message: includeSharedCluster
          ? 'Accounts C001, C004, C008, and C009 share phone 9000000001 and 12 Lake Road (+40 cluster rule).'
          : `Loaded sample demo orders (ORD0001 to ORD0070). Active ledger: ${finalOrders.length.toLocaleString()} orders.`,
        severity: includeSharedCluster ? 'high' : 'info',
        category: includeSharedCluster ? 'identity_cluster' : 'system',
      });
    }
  };

  const handleGenerate10kBenchmark = async () => {
    setUploadError(null);
    setDatasetNotice(null);
    const activeOwnerId = workspaceOwnerId;
    const generated = generate10kBenchmarkOrders();
    const genIds = new Set(generated.map((o) => o.orderId));
    const finalOrders =
      activeRawOrders.length > 0
        ? [...generated, ...activeRawOrders.filter((o) => !genIds.has(o.orderId))]
        : generated;

    const nextIsDemoOnly = activeRawOrders.length === 0 || isDemoDatasetOnly;
    setRiskFilter('ALL');
    setCustomerSearch('');
    setOrderSearch('');
    setPaymentFilter('ALL');
    setHasCustomLocalDataset(true);
    setIsDemoDatasetOnly(nextIsDemoOnly);
    setVisibleCustomerLimit(250);
    setVisibleOrderLimit(250);
    setLocalOrders(finalOrders);
    const snap = saveWorkspaceDataset(activeOwnerId, profile.storeName, finalOrders, undefined, {
      isDemoOnly: nextIsDemoOnly,
    });
    if (snap.persistenceWarning) {
      setDatasetNotice(
        '10,000-order dataset is active in session memory (exceeded browser localStorage quota).'
      );
    }

    const res = analyseOrders(finalOrders, {
      highRiskThreshold: profile.highRiskThreshold,
    });
    setNotifications(
      buildAlertsFromAnalysis(
        res,
        formatCurrency,
        currencyCfg.postalLabel,
        profile.rtoAlertThreshold
      )
    );
    await triggerRiskAlert({
      title: '10,000-Order Demo Dataset Added',
      message: `Checked ${finalOrders.length.toLocaleString()} orders across ${res.customers.length.toLocaleString()} customers & ${res.pincodes.length} pincodes (${res.summary.highRiskCustomers} high risk customers flagged).`,
      severity: 'high',
      category: 'risk_spike',
    });
  };

  const handleResetWorkspaceStorage = async () => {
    if (!rolePermissions.canPurgeData) {
      setUploadError(
        `Clear storage is restricted to the Workspace Owner (current role: ${rolePermissions.label}).`
      );
      return;
    }
    const activeOwnerId = workspaceOwnerId;
    clearWorkspaceStorage(activeOwnerId, profile.storeName);
    setDatasetNotice(null);
    setUploadError(null);
    setHasCustomLocalDataset(false);
    setIsDemoDatasetOnly(false);
    setLocalOrders([]);
    if (!user || IS_PUBLIC_DEMO || !db) {
      setImportHistory([]);
      setReviewsMap({});
      setNotifications([]);
      setStatusBanner('Cleared saved browser storage. Workspace is now empty.');
    } else {
      setStatusBanner('Cleared local browser cache. Showing your synced Google Firestore workspace.');
    }
  };

  const handleExportWorkspaceArchive = () => {
    downloadWorkspaceArchiveJson({
      exportedAt: new Date().toISOString(),
      storeName: profile.storeName,
      currencyCode,
      profile: {
        displayName: profile.displayName,
        storeName: profile.storeName,
        highRiskThreshold: profile.highRiskThreshold,
        rtoAlertThreshold: profile.rtoAlertThreshold,
        pushEnabled: profile.pushEnabled,
      },
      orders: activeRawOrders,
      reviews: reviewsMap,
      importHistory,
    });
    setStatusBanner('Exported full workspace archive JSON.');
  };

  const handleDownloadDpdpExport = async () => {
    setDpdpExporting(true);
    setRetentionFeedback(null);
    try {
      const authHeaders = await getApiAuthHeaders();
      const resp = await fetch('/api/account/export', { headers: authHeaders });
      if (!resp.ok) {
        const errData = (await resp.json().catch(() => ({}))) as { error?: string };
        throw new Error(errData.error || `Export failed (HTTP ${resp.status}).`);
      }
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'rtoiq-dpdp-export.zip';
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setStatusBanner('Downloaded DPDP account export ZIP (JSON + CSVs).');
    } catch (err) {
      setRetentionFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to download DPDP ZIP export.',
      });
    } finally {
      setDpdpExporting(false);
    }
  };

  const handleSaveTenantRetention = async (e: React.FormEvent) => {
    e.preventDefault();
    setRetentionSaving(true);
    setRetentionFeedback(null);
    try {
      const authHeaders = await getApiAuthHeaders();
      const resp = await fetch('/api/tenants/current', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders,
        },
        body: JSON.stringify({
          retentionDaysOrders: tenantRetention.ordersDays,
          retentionDaysAudit: tenantRetention.auditDays,
          retentionDaysWebhooks: tenantRetention.webhooksDays,
          retentionDaysBackups: tenantRetention.backupsDays,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        error?: string;
        code?: string;
        tenant?: {
          retentionDaysOrders?: number;
          retentionDaysAudit?: number;
          retentionDaysWebhooks?: number;
          retentionDaysBackups?: number;
        };
      };
      if (!resp.ok) {
        throw new Error(data.error || 'Unable to update data retention policy.');
      }
      if (data.tenant) {
        setTenantRetention({
          ordersDays: Number(data.tenant.retentionDaysOrders ?? tenantRetention.ordersDays),
          auditDays: Number(data.tenant.retentionDaysAudit ?? tenantRetention.auditDays),
          webhooksDays: Number(data.tenant.retentionDaysWebhooks ?? tenantRetention.webhooksDays),
          backupsDays: Number(data.tenant.retentionDaysBackups ?? tenantRetention.backupsDays),
        });
      }
      setRetentionFeedback({
        type: 'ok',
        text: 'Retention windows saved. Nightly purge enforces these ceilings automatically.',
      });
    } catch (err) {
      setRetentionFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to update retention windows.',
      });
    } finally {
      setRetentionSaving(false);
    }
  };

  const handlePurgeAllWorkspaceData = async () => {
    if (!rolePermissions.canPurgeData) {
      setUploadError(
        `Purge all workspace data is restricted to the Workspace Owner (current role: ${rolePermissions.label}).`
      );
      return;
    }
    const activeOwnerId = workspaceOwnerId;
    clearWorkspaceStorage(activeOwnerId, profile.storeName);
    saveWorkspaceTeam(activeOwnerId, profile.storeName, []);
    saveAlertMailConfig(activeOwnerId, profile.storeName, DEFAULT_ALERT_MAIL_CONFIG);
    savePlaybookConfig(activeOwnerId, profile.storeName, DEFAULT_PLAYBOOK_CONFIG);
    clearAuditTrail(activeOwnerId, profile.storeName);
    setImportHistory([]);
    setReviewsMap({});
    setDatasetNotice(null);

    if (user && !IS_PUBLIC_DEMO && db) {
      setSyncingBatch(true);
      try {
        for (const colName of [
          'orders',
          'reviews',
          'notifications',
          'imports',
          'team_members',
          'mail_configs',
          'playbook_configs',
        ] as const) {
          const snap = await getDocs(
            query(collection(db, colName), where('ownerId', '==', user.uid))
          );
          if (!snap.empty) {
            for (let i = 0; i < snap.docs.length; i += FIRESTORE_WRITE_BATCH_LIMIT) {
              const delBatch = writeBatch(db);
              snap.docs.slice(i, i + FIRESTORE_WRITE_BATCH_LIMIT).forEach((d) => {
                delBatch.delete(d.ref);
              });
              await delBatch.commit();
            }
          }
        }
        setCloudOrders([]);
      } catch (err) {
        console.error('Failed to purge cloud workspace data:', err);
        setUploadError('Local storage cleared, but some Firestore records could not be deleted.');
      } finally {
        setSyncingBatch(false);
      }
    }

    setTeamMembers([]);
    setAlertMailConfig(DEFAULT_ALERT_MAIL_CONFIG);
    setPlaybookConfig(DEFAULT_PLAYBOOK_CONFIG);
    setAuditEntries([]);
    setHasCustomLocalDataset(false);
    setIsDemoDatasetOnly(false);
    setLocalOrders([]);
    setNotifications([]);
    setStatusBanner('Purged all saved workspace data. Workspace is now empty.');
  };

  const handleSimulateRtoSurge = async (targetPincode: string) => {
    const activeOwnerId = workspaceOwnerId;
    const cleanPin = clampString(
      targetPincode || '530004',
      BLUEPRINT_CONSTRAINTS.MAX_PINCODE_LENGTH,
      '530004'
    );
    const baseNum = activeRawOrders.length + 1;
    const simulatedBatch: NormalizedOrder[] = [0, 1, 2].map((offset) => {
      const seq = String(baseNum + offset).padStart(4, '0');
      return {
        orderId: sanitizeId(
          `ORDRTO${seq}`,
          BLUEPRINT_CONSTRAINTS.MAX_ORDER_ID_LENGTH
        ),
        orderDate: clampString(
          new Date().toISOString().slice(0, 10),
          32,
          '2026-10-31'
        ),
        customerId: clampString(
          `CRTO${seq}`,
          BLUEPRINT_CONSTRAINTS.MAX_CUSTOMER_ID_LENGTH,
          'C001'
        ),
        phone: clampString(
          `988800${seq}`,
          BLUEPRINT_CONSTRAINTS.MAX_PHONE_LENGTH
        ),
        address: clampString(
          `${10 + offset} transit hub sector, zone ${cleanPin}`,
          BLUEPRINT_CONSTRAINTS.MAX_ADDRESS_LENGTH
        ),
        pincode: cleanPin,
        paymentMode: 'COD',
        orderValue: 1850,
        orderStatus: 'RTO',
        returnFlag: false,
        refundFlag: false,
        returnReason: '',
      };
    });

    const combined = [...simulatedBatch, ...activeRawOrders];
    const hasCloudSync = Boolean(user && !IS_PUBLIC_DEMO && db);
    setHasCustomLocalDataset(!hasCloudSync);
    setLocalOrders(combined);
    saveWorkspaceDataset(activeOwnerId, profile.storeName, combined);

    if (hasCloudSync && user) {
      try {
        await ensureUserProfileDoc(user);
        const batch = writeBatch(db);
        for (const item of simulatedBatch) {
          const docId = sanitizeId(
            `${user.uid.slice(0, 16)}_${item.orderId}`,
            BLUEPRINT_CONSTRAINTS.MAX_ID_LENGTH
          );
          batch.set(doc(db, 'orders', docId), {
            ownerId: user.uid,
            ...item,
            createdAt: serverTimestamp(),
          });
        }
        await batch.commit();
      } catch (err) {
        console.error('Firestore simulated RTO sync error:', err);
        setHasCustomLocalDataset(true);
        setUploadError('Simulated RTO orders kept locally; Firestore write failed.');
      }
    }

    await triggerRiskAlert({
      title: `RTO Surge Detected in ${currencyCfg.postalLabel} ${cleanPin}`,
      message: `3 consecutive Cash-on-Delivery (COD) parcels were refused at doorstep in zone ${cleanPin}. Geo-spatial heatmap updated.`,
      severity: 'high',
      category: 'rto_surge',
    });
  };

  const handleAddSingleOrder = async (draft: SingleOrderDraft) => {
    if (!requireSignedInToUpload()) return;
    if (!rolePermissions.canMutateOrders) {
      setUploadError(
        `Read-only session (${rolePermissions.label}): switch to Risk Analyst, Admin, or Owner in Settings to add orders.`
      );
      return;
    }
    setUploadError(null);
    const activeOwnerId = workspaceOwnerId;
    const numericOrderVal = Math.max(0, Number(draft.orderValue || 0));
    const singleOrder: NormalizedOrder = {
      orderId: sanitizeId(draft.orderId, BLUEPRINT_CONSTRAINTS.MAX_ORDER_ID_LENGTH),
      orderDate: clampString(draft.orderDate, 32, '2026-10-31'),
      customerId: clampString(
        draft.customerId,
        BLUEPRINT_CONSTRAINTS.MAX_CUSTOMER_ID_LENGTH,
        'C001'
      ),
      phone: clampString(
        draft.phone.replace(/\D/g, ''),
        BLUEPRINT_CONSTRAINTS.MAX_PHONE_LENGTH
      ),
      address: clampString(
        draft.address.toLowerCase().trim(),
        BLUEPRINT_CONSTRAINTS.MAX_ADDRESS_LENGTH
      ),
      pincode: clampString(
        draft.pincode,
        BLUEPRINT_CONSTRAINTS.MAX_PINCODE_LENGTH,
        '560001'
      ),
      paymentMode: clampString(
        draft.paymentMode.toUpperCase(),
        BLUEPRINT_CONSTRAINTS.MAX_PAYMENT_MODE_LENGTH
      ),
      orderValue: numericOrderVal,
      excludedFromGmv: false,
      highValueFlag: numericOrderVal > 1e7,
      orderStatus: clampString(
        draft.orderStatus,
        BLUEPRINT_CONSTRAINTS.MAX_ORDER_STATUS_LENGTH
      ),
      returnFlag: draft.returnFlag,
      refundFlag: draft.refundFlag,
      returnReason: clampString(
        draft.returnFlag ? draft.returnReason || 'Changed mind' : '',
        BLUEPRINT_CONSTRAINTS.MAX_RETURN_REASON_LENGTH
      ),
    };

    const existedBefore = activeRawOrders.some((o) => o.orderId === singleOrder.orderId);
    const updatedOrders = [
      singleOrder,
      ...activeRawOrders.filter((o) => o.orderId !== singleOrder.orderId),
    ];
    const hasCloudSync = Boolean(user && !IS_PUBLIC_DEMO && db);
    setHasCustomLocalDataset(!hasCloudSync);
    setIsDemoDatasetOnly(false);
    setLocalOrders(updatedOrders);
    saveWorkspaceDataset(activeOwnerId, profile.storeName, updatedOrders, undefined, {
      isDemoOnly: false,
    });

    if (hasCloudSync && user) {
      const docId = sanitizeId(
        `${user.uid.slice(0, 16)}_${singleOrder.orderId}`,
        BLUEPRINT_CONSTRAINTS.MAX_ID_LENGTH
      );
      try {
        await ensureUserProfileDoc(user);
        const ref = doc(db, 'orders', docId);
        if (existedBefore) {
          await deleteDoc(ref);
        }
        await setDoc(ref, {
          ownerId: user.uid,
          orderId: singleOrder.orderId,
          orderDate: singleOrder.orderDate,
          customerId: singleOrder.customerId,
          phone: singleOrder.phone,
          address: singleOrder.address,
          pincode: singleOrder.pincode,
          paymentMode: singleOrder.paymentMode,
          orderValue: singleOrder.orderValue,
          orderStatus: singleOrder.orderStatus,
          returnFlag: singleOrder.returnFlag,
          refundFlag: singleOrder.refundFlag,
          returnReason: singleOrder.returnReason,
          createdAt: serverTimestamp(),
        });
      } catch (err) {
        console.error('Firestore single order write failed:', err);
        setHasCustomLocalDataset(true);
        setUploadError('Order added locally; Firestore sync failed.');
      }
    }

    const nextResult = analyseOrders(updatedOrders, {
      highRiskThreshold: profile.highRiskThreshold,
    });
    setNotifications(
      buildAlertsFromAnalysis(
        nextResult,
        formatCurrency,
        currencyCfg.postalLabel,
        profile.rtoAlertThreshold
      )
    );
    const cust = nextResult.customers.find(
      (c) => c.customerId === singleOrder.customerId
    );
    if (cust && cust.riskLevel === 'High') {
      await triggerRiskAlert({
        title: `Order ${singleOrder.orderId} added (${cust.customerId})`,
        message: `Buyer risk score ${cust.riskScore}/100. RTO heuristic score ${cust.rtoProbability}/100 (not an outcome rate).`,
        severity: 'high',
        category: 'risk_spike',
      });
    } else {
      setStatusBanner(
        `Added order ${singleOrder.orderId} (${formatCurrency(singleOrder.orderValue)}) to sales ledger.`
      );
    }
  };

  const handleAddBatchOrders = async (newOrders: NormalizedOrder[], sourceLabel: string) => {
    if (!requireSignedInToUpload()) return;
    if (!rolePermissions.canMutateOrders) {
      setUploadError(
        `Read-only session (${rolePermissions.label}): batch order import is disabled.`
      );
      return;
    }
    setUploadError(null);
    const activeOwnerId = workspaceOwnerId;
    const incomingIds = new Set(newOrders.map((o) => o.orderId));
    const mergedOrders = [
      ...newOrders,
      ...activeRawOrders.filter((o) => !incomingIds.has(o.orderId)),
    ];
    const combined = mergedOrders;
    setHasCustomLocalDataset(true);
    setIsDemoDatasetOnly(false);
    setLocalOrders(combined);
    saveWorkspaceDataset(activeOwnerId, profile.storeName, combined, undefined, {
      isDemoOnly: false,
    });

    if (user && !IS_PUBLIC_DEMO && db) {
      await syncOrdersToFirestore(combined);
    }

    const nextResult = analyseOrders(combined, {
      highRiskThreshold: profile.highRiskThreshold,
    });
    setNotifications(
      buildAlertsFromAnalysis(
        nextResult,
        formatCurrency,
        currencyCfg.postalLabel,
        profile.rtoAlertThreshold
      )
    );
    setStatusBanner(
      `${sourceLabel}: Added ${newOrders.length} order(s). Total ledger now ${combined.length.toLocaleString()} orders.`
    );
  };

  latestBatchMergeRef.current = handleAddBatchOrders;

  const eventsEtagRef = useRef<string | null>(null);

  const fetchIntegrationFeed = async () => {
    if (!user || !activeTenantIdRef.current || IS_PUBLIC_DEMO) return;
    try {
      const authHeaders = await getApiAuthHeaders();
      const headers: Record<string, string> = { ...authHeaders };
      if (eventsEtagRef.current) {
        headers['If-None-Match'] = eventsEtagRef.current;
      }
      const res = await fetch('/api/integrations/events', { headers });
      if (res.status === 304) return;
      if (!res.ok) return;
      const nextEtag = res.headers.get('ETag');
      if (nextEtag) eventsEtagRef.current = nextEtag;
      const data = (await res.json()) as { events?: IntegrationEventItem[] };
      if (Array.isArray(data.events)) {
        setIntegrationEvents(data.events);
        for (const evt of data.events) {
          seenIntegrationEventIdsRef.current.add(evt.eventId);
        }
      }
    } catch {
      // Ignore if running without backend
    }
  };

  const handleClearIntegrationFeed = async () => {
    try {
      const authHeaders = await getApiAuthHeaders();
      await fetch('/api/integrations/events', { method: 'DELETE', headers: authHeaders });
    } catch {
      // Ignore network errors
    }
    setIntegrationEvents([]);
    seenIntegrationEventIdsRef.current.clear();
  };

  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      typeof EventSource === 'undefined' ||
      IS_PUBLIC_DEMO ||
      !user ||
      !activeTenantId
    ) {
      setSseConnected(false);
      return;
    }

    let cancelled = false;
    let stream: EventSource | null = null;
    void fetchIntegrationFeed();

    const connectStream = async () => {
      try {
        const authHeaders = await getApiAuthHeaders();
        const ticketRes = await fetch('/api/integrations/stream-ticket', {
          method: 'POST',
          headers: authHeaders,
        });
        if (!ticketRes.ok || cancelled) return;
        const data = (await ticketRes.json().catch(() => ({}))) as { ticket?: string };
        if (!data.ticket || cancelled) return;

        stream = new EventSource(
          `/api/integrations/stream?ticket=${encodeURIComponent(data.ticket)}`
        );
        stream.addEventListener('connected', () => {
          if (!cancelled) setSseConnected(true);
        });
        stream.addEventListener('integration_orders', (msg: MessageEvent) => {
          try {
            const evt = JSON.parse(msg.data) as IntegrationEventItem;
            setIntegrationEvents((prev) =>
              prev.some((p) => p.eventId === evt.eventId) ? prev : [evt, ...prev].slice(0, 100)
            );
            if (
              !seenIntegrationEventIdsRef.current.has(evt.eventId) &&
              Array.isArray(evt.orders) &&
              evt.orders.length > 0 &&
              latestBatchMergeRef.current
            ) {
              seenIntegrationEventIdsRef.current.add(evt.eventId);
              latestBatchMergeRef.current(
                evt.orders,
                `${evt.source.toUpperCase()} Live Webhook`
              );
            }
          } catch {
            // Ignore malformed SSE payload
          }
        });
        stream.onerror = () => {
          if (!cancelled) setSseConnected(false);
        };
      } catch {
        if (!cancelled) setSseConnected(false);
      }
    };

    void connectStream();
    const fallbackPoll = window.setInterval(() => {
      if (!cancelled && (!stream || stream.readyState !== EventSource.OPEN)) {
        void fetchIntegrationFeed();
      }
    }, 15_000);

    return () => {
      cancelled = true;
      window.clearInterval(fallbackPoll);
      if (stream) stream.close();
      setSseConnected(false);
    };
  }, [user, activeTenantId, activeWorkspaceId]);

  const handleDeleteOrder = async (orderId: string) => {
    if (!rolePermissions.canMutateOrders) {
      setUploadError(
        `Read-only session (${rolePermissions.label}): deleting orders is disabled.`
      );
      return;
    }
    const activeOwnerId = workspaceOwnerId;
    const remaining = activeRawOrders.filter((o) => o.orderId !== orderId);
    const hasCloudSync = Boolean(user && !IS_PUBLIC_DEMO && db);
    const nextIsDemoOnly = remaining.length > 0 ? isDemoDatasetOnly : false;
    setHasCustomLocalDataset(hasCloudSync ? nextIsDemoOnly : remaining.length > 0);
    setIsDemoDatasetOnly(nextIsDemoOnly);
    setLocalOrders(remaining);
    saveWorkspaceDataset(activeOwnerId, profile.storeName, remaining, undefined, {
      isDemoOnly: nextIsDemoOnly,
    });

    if (hasCloudSync && user) {
      const docId = sanitizeId(
        `${user.uid.slice(0, 16)}_${orderId}`,
        BLUEPRINT_CONSTRAINTS.MAX_ID_LENGTH
      );
      if (docId) {
        try {
          await deleteDoc(doc(db, 'orders', docId));
        } catch (err) {
          console.error('Firestore delete order failed:', err);
          setUploadError(`Removed ${orderId} locally, but cloud delete failed.`);
        }
      }
    }

    const nextResult = analyseOrders(remaining, {
      highRiskThreshold: profile.highRiskThreshold,
    });
    setNotifications(
      buildAlertsFromAnalysis(
        nextResult,
        formatCurrency,
        currencyCfg.postalLabel,
        profile.rtoAlertThreshold
      )
    );
    setStatusBanner(`Removed order ${orderId} from active sales ledger.`);
  };

  const handleSaveCustomerReview = async (
    decision: ReviewDecision,
    notes: string
  ) => {
    if (!selectedCustomerForReview) return;
    if (!rolePermissions.canReviewCustomers) {
      setUploadError(
        `Read-only session (${rolePermissions.label}): customer reviews are disabled.`
      );
      return;
    }
    const cid = selectedCustomerForReview.customerId;
    const score = selectedCustomerForReview.riskScore;
    const activeOwnerId = workspaceOwnerId;

    if (user && !IS_PUBLIC_DEMO && db) {
      const reviewId = sanitizeId(
        `${user.uid.slice(0, 16)}_rev_${cid}`,
        BLUEPRINT_CONSTRAINTS.MAX_ID_LENGTH
      );
      const ref = doc(db, 'reviews', reviewId);
      const existing = reviewsMap[cid];
      try {
        await ensureUserProfileDoc(user);
        if (existing) {
          await updateDoc(ref, {
            decision,
            notes: clampString(notes, BLUEPRINT_CONSTRAINTS.MAX_REVIEW_NOTES_LENGTH),
            riskScoreAtReview: score,
            updatedAt: serverTimestamp(),
          });
        } else {
          await setDoc(ref, {
            ownerId: user.uid,
            customerId: clampString(cid, BLUEPRINT_CONSTRAINTS.MAX_CUSTOMER_ID_LENGTH),
            decision,
            notes: clampString(notes, BLUEPRINT_CONSTRAINTS.MAX_REVIEW_NOTES_LENGTH),
            riskScoreAtReview: score,
            updatedAt: serverTimestamp(),
          });
        }
      } catch (err) {
        console.error('Firestore review save failed:', err);
        setUploadError('Saved review locally; Firestore review update failed.');
      }
    } else {
      const nextMap: Record<string, CustomerReviewRecord> = {
        ...reviewsMap,
        [cid]: {
          reviewId: `local_rev_${cid}`,
          ownerId: activeOwnerId,
          customerId: cid,
          decision,
          notes,
          riskScoreAtReview: score,
          updatedAt: new Date().toISOString(),
        },
      };
      setReviewsMap(nextMap);
      saveWorkspaceReviews(activeOwnerId, profile.storeName, nextMap);
    }

    logWorkspaceAudit(
      'Customer Case Reviewed',
      `${cid} marked "${DECISION_LABELS[decision]}" (Score ${score}/100)`
    );

    await triggerRiskAlert({
      title: `Disposition saved for ${cid}`,
      message: `Marked as "${DECISION_LABELS[decision]}" (Score ${score}/100).`,
      severity: 'info',
      category: 'system',
    });
  };

  const handleSaveStoreSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rolePermissions.canEditRules) {
      setUploadError(
        `Settings locked for ${rolePermissions.label}. Only Admin or Workspace Owner can modify store rules.`
      );
      return;
    }
    const activeOwnerId = workspaceOwnerId;
    const nextHighThreshold = Math.min(90, Math.max(25, Number(profile.highRiskThreshold || 50)));
    const nextRtoThreshold = Math.min(80, Math.max(5, Number(profile.rtoAlertThreshold || 20)));
    const cleanStoreName = clampString(
      profile.storeName,
      BLUEPRINT_CONSTRAINTS.MAX_STORE_NAME_LENGTH,
      'UrbanLoom D2C'
    );
    const cleanDisplayName = clampString(
      profile.displayName,
      BLUEPRINT_CONSTRAINTS.MAX_DISPLAY_NAME_LENGTH,
      'Store Ops'
    );

    if (user && !IS_PUBLIC_DEMO && db) {
      try {
        await ensureUserProfileDoc(user);
        await updateDoc(doc(db, 'users', user.uid), {
          displayName: cleanDisplayName,
          storeName: cleanStoreName,
          theme,
          pushEnabled: Boolean(profile.pushEnabled),
          highRiskThreshold: nextHighThreshold,
          rtoAlertThreshold: nextRtoThreshold,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        console.error('Firestore settings update failed:', err);
        setUploadError('Settings saved locally; Firestore update failed.');
      }
    } else {
      saveWorkspaceProfile(activeOwnerId, {
        displayName: cleanDisplayName,
        storeName: cleanStoreName,
        pushEnabled: Boolean(profile.pushEnabled),
        highRiskThreshold: nextHighThreshold,
        rtoAlertThreshold: nextRtoThreshold,
      });
      saveWorkspaceDataset(activeOwnerId, cleanStoreName, activeRawOrders, undefined, {
        isDemoOnly: isDemoDatasetOnly,
      });
      saveWorkspaceReviews(activeOwnerId, cleanStoreName, reviewsMap);
      saveWorkspaceTeam(activeOwnerId, cleanStoreName, teamMembers);
      saveAlertMailConfig(activeOwnerId, cleanStoreName, alertMailConfig);
      savePlaybookConfig(activeOwnerId, cleanStoreName, playbookConfig);
    }

    setStoreWorkspaces(registerStoreWorkspace(activeOwnerId, cleanStoreName));
    logWorkspaceAudit(
      'Store Rules Saved',
      `Buyer risk ${nextHighThreshold}/100, Zone RTO ${nextRtoThreshold}%`
    );

    await triggerRiskAlert({
      title: 'Rules updated',
      message: `High-risk score cutoff: ${nextHighThreshold}/100, ${currencyCfg.postalLabel} RTO cutoff: ${nextRtoThreshold}%.`,
      severity: 'info',
      category: 'system',
    });
  };

  const handleSavePlaybookConfig = async (nextConfig: PlaybookConfig) => {
    if (!rolePermissions.canEditRules) {
      setUploadError(
        `Playbooks locked for ${rolePermissions.label}. Only Admin or Owner can change rules.`
      );
      return;
    }
    const activeOwnerId = workspaceOwnerId;
    setPlaybookConfig(nextConfig);
    savePlaybookConfig(activeOwnerId, profile.storeName, nextConfig);
    logWorkspaceAudit(
      'Playbook Updated',
      `High-COD verify ${nextConfig.autoVerifyHighCod ? 'ON' : 'OFF'} (>= ${nextConfig.highCodVerifyAmount})`
    );

    if (user && !IS_PUBLIC_DEMO && db) {
      try {
        await ensureUserProfileDoc(user);
        const cfgId = sanitizeId(user.uid, BLUEPRINT_CONSTRAINTS.MAX_ID_LENGTH);
        await setDoc(doc(db, 'playbook_configs', cfgId), {
          ownerId: user.uid,
          autoVerifyHighCod: Boolean(nextConfig.autoVerifyHighCod),
          highCodVerifyAmount: Math.min(1_000_000, Math.max(0, Number(nextConfig.highCodVerifyAmount || 0))),
          autoHoldIdentityRings: Boolean(nextConfig.autoHoldIdentityRings),
          autoBlockHighRtoZones: Boolean(nextConfig.autoBlockHighRtoZones),
          autoEmailOnRtoSurge: Boolean(nextConfig.autoEmailOnRtoSurge),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        console.error('Firestore playbook config save failed:', err);
      }
    }
  };

  const handleSwitchTenant = async (nextTenantId: string) => {
    if (!nextTenantId || nextTenantId === activeTenantId) return;
    await bootstrapServerSession(user, nextTenantId);
    setStatusBanner('Switched active organization.');
  };

  const handleCreateTenant = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = clampString(newTenantInput, BLUEPRINT_CONSTRAINTS.MAX_STORE_NAME_LENGTH);
    if (!clean || !user || IS_PUBLIC_DEMO) return;
    try {
      const authHeaders = await getApiAuthHeaders();
      const resp = await fetch('/api/tenants', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({ name: clean, currency: currencyCode }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        error?: string;
        tenant?: { id: string; name: string };
        workspace?: { id: string };
      };
      if (!resp.ok || !data.tenant) {
        setUploadError(data.error || 'Could not create organization.');
        return;
      }
      setNewTenantInput('');
      setIsAddingTenant(false);
      await bootstrapServerSession(user, data.tenant.id, data.workspace?.id);
      setStatusBanner(`Created organization "${data.tenant.name}".`);
    } catch {
      setUploadError('Network error creating organization.');
    }
  };

  const handleSwitchStoreWorkspace = async (nextStoreName: string) => {
    const clean = clampString(nextStoreName, BLUEPRINT_CONSTRAINTS.MAX_STORE_NAME_LENGTH, 'UrbanLoom D2C');
    const matchedWs = tenantWorkspaces.find((w) => w.name === clean);
    if (user && !IS_PUBLIC_DEMO && activeTenantId && matchedWs) {
      await bootstrapServerSession(user, activeTenantId, matchedWs.id);
    }
    const activeOwnerId = workspaceOwnerId;
    setStoreWorkspaces(registerStoreWorkspace(activeOwnerId, clean));

    const nextProfile = { ...profile, storeName: clean };
    setProfile(nextProfile);
    if (user && !IS_PUBLIC_DEMO && db) {
      try {
        await ensureUserProfileDoc(user);
        await updateDoc(doc(db, 'users', user.uid), {
          displayName: clampString(
            nextProfile.displayName,
            BLUEPRINT_CONSTRAINTS.MAX_DISPLAY_NAME_LENGTH,
            'Store Owner'
          ),
          storeName: clean,
          theme,
          pushEnabled: Boolean(nextProfile.pushEnabled),
          highRiskThreshold: Math.min(90, Math.max(25, Number(nextProfile.highRiskThreshold || 50))),
          rtoAlertThreshold: Math.min(80, Math.max(5, Number(nextProfile.rtoAlertThreshold || 20))),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        console.error('Firestore store switch update failed:', err);
      }
      setAuditEntries(loadAuditTrail(activeOwnerId, clean));
      setStatusBanner(`Switched active store workspace to ${clean}.`);
      return;
    }

    saveWorkspaceProfile(activeOwnerId, {
      displayName: nextProfile.displayName,
      storeName: clean,
      pushEnabled: nextProfile.pushEnabled,
      highRiskThreshold: nextProfile.highRiskThreshold,
      rtoAlertThreshold: nextProfile.rtoAlertThreshold,
    });

    const loaded = loadWorkspaceDataset(activeOwnerId, clean, { skipDemo: true });
    const nextOrders = loaded && loaded.orders.length > 0 ? loaded.orders : [];
    setLocalOrders(nextOrders);
    setHasCustomLocalDataset(nextOrders.length > 0);
    setIsDemoDatasetOnly(Boolean(loaded?.isDemoOnly));
    setReviewsMap(loadWorkspaceReviews(activeOwnerId, clean));
    setImportHistory(loadImportHistory(activeOwnerId, clean));
    setTeamMembers(loadWorkspaceTeam(activeOwnerId, clean));
    setAlertMailConfig(loadAlertMailConfig(activeOwnerId, clean));
    setPlaybookConfig(loadPlaybookConfig(activeOwnerId, clean));
    setAuditEntries(loadAuditTrail(activeOwnerId, clean));
    setNotifications(
      nextOrders.length > 0
        ? buildAlertsFromAnalysis(
            analyseOrders(nextOrders, { highRiskThreshold: nextProfile.highRiskThreshold }),
            formatCurrency,
            currencyCfg.postalLabel,
            nextProfile.rtoAlertThreshold
          )
        : []
    );
    setStatusBanner(`Switched workspace to ${clean} (${nextOrders.length.toLocaleString()} orders).`);
  };

  const handleCreateStoreWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = clampString(newStoreInput, BLUEPRINT_CONSTRAINTS.MAX_STORE_NAME_LENGTH);
    if (!clean) return;

    if (user && !IS_PUBLIC_DEMO && activeTenantId) {
      try {
        const authHeaders = await getApiAuthHeaders();
        const resp = await fetch('/api/workspaces', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders },
          body: JSON.stringify({ name: clean, currencyCode }),
        });
        const data = (await resp.json().catch(() => ({}))) as {
          error?: string;
          code?: string;
          workspace?: { id: string; name: string };
        };
        if (resp.ok && data.workspace) {
          setNewStoreInput('');
          setIsAddingStore(false);
          await bootstrapServerSession(user, activeTenantId, data.workspace.id);
          setStatusBanner(`Created workspace "${data.workspace.name}".`);
          return;
        }
      } catch {
        // Fall back to local store switch if backend unreachable
      }
    }

    setNewStoreInput('');
    setIsAddingStore(false);
    await handleSwitchStoreWorkspace(clean);
  };

  const handleAddTeamMember = async (input: {
    displayName: string;
    email: string;
    role: Exclude<TeamRole, 'owner'>;
    emailAlertsOptIn: boolean;
  }) => {
    if (!rolePermissions.canManageTeam) {
      setUploadError(
        `Team management requires Admin or Owner role (active: ${rolePermissions.label}).`
      );
      return;
    }
    const activeOwnerId = workspaceOwnerId;
    const memberId = sanitizeId(
      `${activeOwnerId.slice(0, 12)}_mem_${Date.now().toString(36)}`,
      BLUEPRINT_CONSTRAINTS.MAX_ID_LENGTH
    );
    const nextRecord: TeamMemberRecord = {
      memberId,
      ownerId: activeOwnerId,
      email: clampString(input.email.toLowerCase(), BLUEPRINT_CONSTRAINTS.MAX_EMAIL_LENGTH),
      displayName: clampString(input.displayName, BLUEPRINT_CONSTRAINTS.MAX_DISPLAY_NAME_LENGTH),
      role: input.role,
      status: 'active',
      emailAlertsOptIn: input.emailAlertsOptIn,
      addedAt: new Date().toISOString(),
    };
    const nextMembers = [nextRecord, ...teamMembers];
    setTeamMembers(nextMembers);
    saveWorkspaceTeam(activeOwnerId, profile.storeName, nextMembers);

    if (user && !IS_PUBLIC_DEMO && db) {
      try {
        await ensureUserProfileDoc(user);
        await setDoc(doc(db, 'team_members', memberId), {
          ownerId: user.uid,
          memberId,
          email: nextRecord.email,
          displayName: nextRecord.displayName,
          role: nextRecord.role,
          status: nextRecord.status,
          emailAlertsOptIn: nextRecord.emailAlertsOptIn,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        console.error('Firestore add team member failed:', err);
        setUploadError('Member saved locally; Firestore sync failed.');
      }
    }

    logWorkspaceAudit(
      'Team Member Added',
      `${nextRecord.displayName} (${nextRecord.role.toUpperCase()})`
    );

    setStatusBanner(
      `Added ${nextRecord.displayName} (${nextRecord.role.toUpperCase()}) to workspace team.`
    );
  };

  const handleUpdateTeamMember = async (
    memberId: string,
    patch: Partial<Pick<TeamMemberRecord, 'role' | 'status' | 'emailAlertsOptIn'>>
  ) => {
    if (!rolePermissions.canManageTeam) {
      setUploadError(
        `Team updates require Admin or Owner role (active: ${rolePermissions.label}).`
      );
      return;
    }
    if (user && !IS_PUBLIC_DEMO && activeTenantId) {
      try {
        const authHeaders = await getApiAuthHeaders();
        const serverPatch: Record<string, unknown> = {};
        if (patch.role) serverPatch.role = patch.role.toUpperCase();
        if (patch.status) {
          serverPatch.status = patch.status === 'revoked' ? 'SUSPENDED' : 'ACTIVE';
        }
        if (patch.emailAlertsOptIn !== undefined) {
          serverPatch.emailAlertsOptIn = patch.emailAlertsOptIn;
        }
        const resp = await fetch(`/api/team/members/${encodeURIComponent(memberId)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', ...authHeaders },
          body: JSON.stringify(serverPatch),
        });
        const data = (await resp.json().catch(() => ({}))) as { error?: string };
        if (!resp.ok) {
          setUploadError(data.error || 'Could not update team member.');
          return;
        }
        await bootstrapServerSession(user, activeTenantId, activeWorkspaceId || undefined);
        return;
      } catch {
        setUploadError('Network error updating team member.');
        return;
      }
    }

    const activeOwnerId = workspaceOwnerId;
    const target = teamMembers.find((m) => m.memberId === memberId);
    if (!target) return;
    const updatedMember: TeamMemberRecord = { ...target, ...patch };
    const nextMembers = teamMembers.map((m) =>
      m.memberId === memberId ? updatedMember : m
    );
    setTeamMembers(nextMembers);
    saveWorkspaceTeam(activeOwnerId, profile.storeName, nextMembers);
  };

  const handleRemoveTeamMember = async (memberId: string) => {
    if (!rolePermissions.canManageTeam) {
      setUploadError(
        `Removing team members requires Admin or Owner role (active: ${rolePermissions.label}).`
      );
      return;
    }
    if (user && !IS_PUBLIC_DEMO && activeTenantId) {
      try {
        const authHeaders = await getApiAuthHeaders();
        const resp = await fetch(`/api/team/members/${encodeURIComponent(memberId)}`, {
          method: 'DELETE',
          headers: authHeaders,
        });
        const data = (await resp.json().catch(() => ({}))) as { error?: string };
        if (!resp.ok) {
          setUploadError(data.error || 'Could not remove team member.');
          return;
        }
        await bootstrapServerSession(user, activeTenantId, activeWorkspaceId || undefined);
        return;
      } catch {
        setUploadError('Network error removing team member.');
        return;
      }
    }

    const activeOwnerId = workspaceOwnerId;
    const nextMembers = teamMembers.filter((m) => m.memberId !== memberId);
    setTeamMembers(nextMembers);
    saveWorkspaceTeam(activeOwnerId, profile.storeName, nextMembers);
  };

  const handleSaveMailConfig = async (nextConfig: AlertMailConfig) => {
    if (!rolePermissions.canEditRules) {
      setUploadError(
        `Mail settings locked for ${rolePermissions.label}. Only Admin or Workspace Owner can update alert recipients.`
      );
      return;
    }
    const activeOwnerId = workspaceOwnerId;
    setAlertMailConfig(nextConfig);
    saveAlertMailConfig(activeOwnerId, profile.storeName, nextConfig);

    if (user && !IS_PUBLIC_DEMO && db) {
      try {
        await ensureUserProfileDoc(user);
        const cfgId = sanitizeId(user.uid, BLUEPRINT_CONSTRAINTS.MAX_ID_LENGTH);
        await setDoc(doc(db, 'mail_configs', cfgId), {
          ownerId: user.uid,
          emailAlertsEnabled: nextConfig.emailAlertsEnabled,
          minSeverity: nextConfig.minSeverity,
          recipients: nextConfig.recipients.slice(0, 20),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        console.error('Firestore mail config save failed:', err);
      }
    }
  };

  const handleSendTestEmail = async (): Promise<EmailDeliveryLogItem | null> => {
    const res = await dispatchEmailForAlert({
      title: `Test Risk Alert from ${profile.storeName}`,
      message: `Verified alert email delivery for ${operatorSession.operatorName} (${rolePermissions.label}). Current ledger has ${analysis.summary.highRiskCustomers} high-risk buyer(s) and ${analysis.summary.rtoOrders} RTO order(s).`,
      severity: 'info',
      category: 'system',
    });
    if (res?.delivered) {
      setStatusBanner(`Test email sent to ${res.recipients.join(', ')}.`);
    } else if (res) {
      setStatusBanner(`Mail logged (${res.statusNote})`);
    }
    return res;
  };

  const handleSendAlertToMail = async (notif: RiskNotificationDoc) => {
    if (alertMailConfig.recipients.length === 0) {
      setUploadError(
        'Add at least one recipient in Settings -> Send Alerts & Notifications to Mail before sending an alert email.'
      );
      return;
    }
    const delivery = await dispatchEmailForAlert({
      title: notif.title,
      message: notif.message,
      severity: notif.severity,
      category: notif.category,
    });
    if (!delivery) {
      setUploadError('Could not reach /api/alerts/email on server.');
      return;
    }
    if (delivery.delivered) {
      setStatusBanner(
        `Sent "${notif.title}" via ${delivery.provider.toUpperCase()} to ${delivery.recipients.join(', ')}.`
      );
    } else {
      setStatusBanner(`Mail status: ${delivery.statusNote}`);
    }
  };

  const handleMarkNotificationRead = async (notif: RiskNotificationDoc) => {
    if (user && !IS_PUBLIC_DEMO && db && !notif.id.startsWith('local_')) {
      try {
        await updateDoc(doc(db, 'notifications', notif.id), {
          read: true,
        });
      } catch (err) {
        console.error('Firestore mark read failed:', err);
      }
    } else {
      setNotifications((prev) =>
        prev.map((n) => (n.id === notif.id ? { ...n, read: true } : n))
      );
    }
  };

  const handleDeleteNotification = async (notif: RiskNotificationDoc) => {
    if (user && !IS_PUBLIC_DEMO && db && !notif.id.startsWith('local_')) {
      try {
        await deleteDoc(doc(db, 'notifications', notif.id));
      } catch (err) {
        console.error('Firestore delete notification failed:', err);
      }
    } else {
      setNotifications((prev) => prev.filter((n) => n.id !== notif.id));
    }
  };

  const toggleTheme = async () => {
    const nextTheme = theme === 'dark' ? 'light' : 'dark';
    setTheme(nextTheme);
    setProfile((prev) => ({ ...prev, theme: nextTheme }));
    if (user && !IS_PUBLIC_DEMO && db) {
      try {
        await ensureUserProfileDoc(user);
        await updateDoc(doc(db, 'users', user.uid), {
          displayName: clampString(
            profile.displayName,
            BLUEPRINT_CONSTRAINTS.MAX_DISPLAY_NAME_LENGTH,
            'Store Ops'
          ),
          storeName: clampString(
            profile.storeName,
            BLUEPRINT_CONSTRAINTS.MAX_STORE_NAME_LENGTH,
            'UrbanLoom D2C'
          ),
          theme: nextTheme,
          pushEnabled: Boolean(profile.pushEnabled),
          highRiskThreshold: Math.min(90, Math.max(25, Number(profile.highRiskThreshold || 50))),
          rtoAlertThreshold: Math.min(80, Math.max(5, Number(profile.rtoAlertThreshold || 20))),
          updatedAt: serverTimestamp(),
        });
      } catch {
        // Ignore transient update error during initial bootstrap
      }
    }
  };

  if (legalRoute) {
    return (
      <LegalDocumentPage
        route={legalRoute}
        theme={theme}
        isAuthenticated={canAccessWorkspace}
        onToggleTheme={() =>
          setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))
        }
        onNavigateLegal={navigateLegalRoute}
        onExitLegal={exitLegalRoute}
      />
    );
  }

  if (auth && !authReady) {
    return (
      <div className="min-h-screen bg-[#FAFAFA] dark:bg-[#09090B] text-black dark:text-white flex items-center justify-center p-6">
        <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] px-6 py-4 text-xs text-neutral-600 dark:text-neutral-300 shadow-sm">
          Checking your Google sign-in session…
        </div>
      </div>
    );
  }

  if (!canAccessWorkspace) {
    return (
      <>
        <LandingPage
          theme={theme}
          onToggleTheme={() =>
            setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))
          }
          onEnterWorkspace={() => {
            enterOpenWorkspace();
          }}
          onConnectShopify={() => {
            enterOpenWorkspace();
            openConnectorsIfAllowed();
          }}
          onOpenLegal={(tab) => setLegalModalTab(tab)}
          onNavigateLegal={navigateLegalRoute}
        />

        {isLandingAuthOpen && (
          <AccountAuthModal
            required={false}
            currentUser={null}
            mfaRequiredByOrg={mfaRequiredByOrg}
            mfaEnrolled={mfaEnrolled}
            getAuthHeaders={getApiAuthHeaders}
            onEnterDemo={() => enterOpenWorkspace()}
            onSignOut={handleSignOut}
            onNavigateLegal={navigateLegalRoute}
            onClose={() => setIsLandingAuthOpen(false)}
          />
        )}

        {legalModalTab && (
          <LegalComplianceModal
            initialTab={legalModalTab}
            storeName={profile.storeName}
            currencyConfig={currencyCfg}
            piiMaskingEnabled={piiMaskingEnabled}
            onTogglePiiMasking={handleTogglePiiMasking}
            onNavigateLegal={navigateLegalRoute}
            onClose={() => setLegalModalTab(null)}
          />
        )}
      </>
    );
  }

  return (
    <div className="min-h-screen bg-[#FAFAFA] dark:bg-[#09090B] text-black dark:text-white flex flex-col overflow-x-hidden">
      <input
        ref={fileInputRef}
        type="file"
        accept=".csv,text/csv"
        onChange={handleCsvFileUpload}
        className="hidden"
      />

      {/* Mobile & Tablet Top Bar */}
      <header className="lg:hidden sticky top-0 z-30 bg-white/95 dark:bg-[#111113]/95 backdrop-blur-xs border-b border-neutral-200 dark:border-neutral-800 px-4 py-2.5 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setActiveTab('overview')}
          aria-label="RTOIQ Dashboard"
          className="text-left min-w-0 cursor-pointer flex flex-col gap-0.5"
        >
          <RtoiqLogo variant="full" className="h-5 w-auto" />
          <div className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate">
            {profile.storeName}
          </div>
        </button>

        <div className="flex items-center gap-1.5 shrink-0">
          <select
            aria-label="Mobile currency selector"
            value={currencyCode}
            onChange={(e) => handleCurrencyChange(e.target.value as CurrencyCode)}
            className="border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 px-2 py-1.5 text-xs font-mono text-black dark:text-white rounded-lg cursor-pointer"
          >
            {WORLD_CURRENCIES.map((c) => (
              <option key={c.code} value={c.code}>
                {c.code}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={handleTogglePiiMasking}
            className="px-2 py-1.5 text-[11px] font-mono border border-neutral-200 dark:border-neutral-800 rounded-lg text-neutral-600 dark:text-neutral-300 cursor-pointer whitespace-nowrap"
          >
            {piiMaskingEnabled ? 'Unmask' : 'Mask PII'}
          </button>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Toggle color theme"
            className="p-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 cursor-pointer"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={() => setIsIntakeModalOpen(true)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-black text-white dark:bg-white dark:text-black rounded-lg cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add</span>
          </button>
        </div>
      </header>

      {/* Minimal Single-Sidebar Workspace Architecture */}
      <div className="flex-1 flex flex-col lg:flex-row w-full min-h-screen pb-16 lg:pb-0">
        {/* Minimal Left Navigation Rail */}
        <aside
          className={`hidden lg:flex ${
            isSidebarCollapsed ? 'lg:w-16' : 'lg:w-56'
          } shrink-0 flex-col justify-between border-r border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] px-3 py-5 lg:sticky lg:top-0 lg:h-screen transition-[width] duration-200`}
        >
          <div className="space-y-6">
            {/* Brand + Collapse Toggle */}
            <div className="px-2 flex items-center justify-between gap-2">
              {isSidebarCollapsed ? (
                <button
                  type="button"
                  onClick={() => setActiveTab('overview')}
                  aria-label="RTOIQ Dashboard"
                  title="RTOIQ Dashboard"
                  className="cursor-pointer mx-auto"
                >
                  <RtoiqLogo variant="mark" className="h-6 w-6" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setActiveTab('overview')}
                  aria-label="RTOIQ Dashboard"
                  className="text-left cursor-pointer truncate min-w-0 flex flex-col gap-1"
                >
                  <RtoiqLogo variant="full" className="h-6 w-auto" />
                  <div className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate">
                    {profile.storeName} · {rolePermissions.label}
                  </div>
                </button>
              )}
              <button
                type="button"
                onClick={() => setIsSidebarCollapsed((prev) => !prev)}
                title={isSidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                aria-label={isSidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                className="p-1.5 rounded-lg text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors cursor-pointer shrink-0"
              >
                {isSidebarCollapsed ? (
                  <PanelLeftOpen className="w-4 h-4" />
                ) : (
                  <PanelLeftClose className="w-4 h-4" />
                )}
              </button>
            </div>

            {!isSidebarCollapsed && (
              <div className="px-1 space-y-2">
                {userTenants.length > 0 && (
                  <div className="space-y-1">
                    <div className="text-[10px] uppercase tracking-wider text-neutral-400 dark:text-neutral-500 font-medium">
                      Organization
                    </div>
                    <div className="flex items-center gap-1">
                      <select
                        aria-label="Active organization"
                        value={activeTenantId}
                        onChange={(e) => {
                          void handleSwitchTenant(e.target.value);
                        }}
                        className="flex-1 min-w-0 border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 rounded-md px-2 py-1 text-xs font-medium text-black dark:text-white truncate cursor-pointer"
                      >
                        {userTenants.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name} ({t.role})
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => setIsAddingTenant((prev) => !prev)}
                        title="Create organization"
                        aria-label="Create organization"
                        className="px-2 py-1 text-xs font-medium border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] hover:bg-neutral-50 dark:hover:bg-neutral-900 text-black dark:text-white rounded-md cursor-pointer shrink-0"
                      >
                        +
                      </button>
                    </div>
                    {isAddingTenant && (
                      <form onSubmit={handleCreateTenant} className="flex items-center gap-1">
                        <input
                          type="text"
                          maxLength={100}
                          value={newTenantInput}
                          onChange={(e) => setNewTenantInput(e.target.value)}
                          placeholder="New organization name"
                          className="flex-1 min-w-0 border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 rounded-md px-2 py-1 text-xs text-black dark:text-white"
                        />
                        <button
                          type="submit"
                          className="px-2 py-1 text-xs font-medium bg-black text-white dark:bg-white dark:text-black rounded-md cursor-pointer shrink-0"
                        >
                          Add
                        </button>
                      </form>
                    )}
                  </div>
                )}

                <div className="space-y-1">
                  <div className="text-[10px] uppercase tracking-wider text-neutral-400 dark:text-neutral-500 font-medium">
                    Workspace
                  </div>
                  <div className="flex items-center gap-1">
                    <select
                      aria-label="Active store workspace"
                      value={profile.storeName}
                      onChange={(e) => {
                        void handleSwitchStoreWorkspace(e.target.value);
                      }}
                      className="flex-1 min-w-0 border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 rounded-md px-2 py-1 text-xs font-medium text-black dark:text-white truncate cursor-pointer"
                    >
                      {storeWorkspaces.map((name) => (
                        <option key={name} value={name}>
                          {name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => setIsAddingStore((prev) => !prev)}
                      title="Create store workspace"
                      aria-label="Create store workspace"
                      className="px-2 py-1 text-xs font-medium border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] hover:bg-neutral-50 dark:hover:bg-neutral-900 text-black dark:text-white rounded-md cursor-pointer shrink-0"
                    >
                      +
                    </button>
                  </div>
                  {isAddingStore && (
                    <form onSubmit={handleCreateStoreWorkspace} className="flex items-center gap-1">
                      <input
                        type="text"
                        maxLength={100}
                        value={newStoreInput}
                        onChange={(e) => setNewStoreInput(e.target.value)}
                        placeholder="New store name"
                        className="flex-1 min-w-0 border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 rounded-md px-2 py-1 text-xs text-black dark:text-white"
                      />
                      <button
                        type="submit"
                        className="px-2 py-1 text-xs font-medium bg-black text-white dark:bg-white dark:text-black rounded-md cursor-pointer shrink-0"
                      >
                        Add
                      </button>
                    </form>
                  )}
                </div>
              </div>
            )}

            {/* Primary Add / Upload Button (Pure Black & White) */}
            <div className="px-1">
              <button
                type="button"
                onClick={() => setIsIntakeModalOpen(true)}
                title="Add or upload orders"
                className={`w-full flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-medium text-white bg-black hover:bg-neutral-800 dark:bg-white dark:text-black dark:hover:bg-neutral-200 rounded-lg transition-colors cursor-pointer ${
                  isSidebarCollapsed ? 'px-0' : ''
                }`}
              >
                <Plus className="w-3.5 h-3.5 shrink-0" />
                {!isSidebarCollapsed && <span>Add / Upload CSV</span>}
              </button>
            </div>

            {/* 5 Minimal Navigation Links */}
            <nav className="space-y-1 px-1" aria-label="Main Navigation">
              {(
                [
                  {
                    id: 'overview',
                    label: 'Overview',
                    meta: '',
                    metaColor: '',
                    Icon: BarChart3,
                  },
                  {
                    id: 'customers',
                    label: 'Customers',
                    meta: String(analysis.summary.highRiskCustomers),
                    metaColor: 'text-[#EF4444] dark:text-red-400',
                    Icon: Users,
                  },
                  {
                    id: 'pincode',
                    label: `${currencyCfg.postalLabel}s`,
                    meta: String(analysis.pincodes.length),
                    metaColor: 'text-amber-600 dark:text-amber-400',
                    Icon: MapPin,
                  },
                  {
                    id: 'data',
                    label: 'Orders',
                    meta: String(analysis.summary.totalOrders),
                    metaColor: 'text-blue-600 dark:text-blue-400',
                    Icon: FileSpreadsheet,
                  },
                  {
                    id: 'rules',
                    label: 'Settings',
                    meta: unreadNotificationsCount > 0 ? String(unreadNotificationsCount) : '',
                    metaColor: 'text-[#16A34A] dark:text-emerald-400',
                    Icon: Bell,
                  },
                ] as const
              ).map((item) => {
                const NavIcon = item.Icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveTab(item.id)}
                    title={item.label}
                    className={`w-full flex items-center ${
                      isSidebarCollapsed ? 'justify-center px-2' : 'justify-between px-2.5'
                    } py-2 text-xs rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? 'bg-black text-white dark:bg-white dark:text-black font-medium'
                        : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-900 hover:text-black dark:hover:text-white'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2.5 truncate">
                      <NavIcon
                        className={`w-4 h-4 shrink-0 ${
                          active
                            ? 'text-white dark:text-black'
                            : 'text-neutral-500 dark:text-neutral-400'
                        }`}
                      />
                      {!isSidebarCollapsed && <span className="truncate">{item.label}</span>}
                    </span>
                    {!isSidebarCollapsed && item.meta && (
                      <span
                        className={`font-mono tabular-nums text-[11px] font-semibold ${
                          active ? 'text-white dark:text-black' : item.metaColor
                        }`}
                      >
                        {item.meta}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
          </div>

          {/* Minimal Bottom Controls */}
          <div className="px-2 pt-4 border-t border-neutral-200 dark:border-neutral-800 space-y-3 text-xs">
            {isSidebarCollapsed ? (
              <div className="flex flex-col items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsAccountModalOpen(true)}
                  title={user?.email || 'Switch Google Account'}
                  className="p-2 rounded-lg text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white cursor-pointer"
                >
                  <UserCircle className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={toggleTheme}
                  title="Toggle theme"
                  className="p-2 rounded-lg text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white cursor-pointer"
                >
                  {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
                </button>
              </div>
            ) : (
              <>
                {/* Optional Demo Data Presets (Opt-In Only) */}
                <div className="space-y-1.5">
                  <div className="text-[10px] uppercase tracking-wider text-neutral-400 dark:text-neutral-500 font-medium">
                    Optional Demo Data
                  </div>
                  <div className="flex items-center justify-between gap-1 text-[11px] text-neutral-500">
                    <button
                      type="button"
                      onClick={() => handleLoadSampleDataset(false)}
                      className="hover:text-black dark:hover:text-white cursor-pointer"
                    >
                      + 70 Demo
                    </button>
                    <span>·</span>
                    <button
                      type="button"
                      onClick={() => handleLoadSampleDataset(true)}
                      className="hover:text-black dark:hover:text-white cursor-pointer"
                    >
                      + 73 Ring
                    </button>
                    <span>·</span>
                    <button
                      type="button"
                      onClick={handleGenerate10kBenchmark}
                      className="hover:text-black dark:hover:text-white cursor-pointer"
                    >
                      + 10k Demo
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={handleLoadMessyDemoCsv}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium rounded-md border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 text-neutral-700 dark:text-neutral-300 hover:text-black dark:hover:text-white cursor-pointer transition-colors"
                  >
                    <FileSpreadsheet className="w-3 h-3 shrink-0" />
                    <span>Load Messy CSV Demo</span>
                  </button>
                </div>

                {/* Currency & Theme Row */}
                <div className="flex items-center justify-between gap-2">
                  <select
                    aria-label="Select store currency"
                    value={currencyCode}
                    onChange={(e) => handleCurrencyChange(e.target.value as CurrencyCode)}
                    className="border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 px-2 py-1 text-xs font-mono text-black dark:text-white cursor-pointer rounded-md"
                  >
                    {WORLD_CURRENCIES.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.code} ({c.symbol.trim()})
                      </option>
                    ))}
                  </select>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleTogglePiiMasking}
                      title="Toggle PII Masking"
                      className="text-[11px] font-mono text-neutral-500 hover:text-black dark:hover:text-white cursor-pointer"
                    >
                      {piiMaskingEnabled ? 'Show Info' : 'Hide Info'}
                    </button>
                    <button
                      type="button"
                      onClick={toggleTheme}
                      title="Switch theme"
                      className="p-1.5 rounded-md border border-neutral-200 dark:border-neutral-800 text-neutral-600 hover:text-black dark:text-neutral-300 dark:hover:text-white cursor-pointer"
                    >
                      {theme === 'dark' ? (
                        <Sun className="w-3.5 h-3.5" />
                      ) : (
                        <Moon className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </div>

                {currencyCode !== 'INR' && (
                  <button
                    type="button"
                    onClick={handleToggleConvertMode}
                    className="text-[10px] font-mono text-neutral-500 hover:text-black dark:hover:text-white underline cursor-pointer block truncate"
                  >
                    1 INR = {currencyCfg.rateFromInr} {currencyCfg.code} ({convertSampleRates ? 'Converted' : '1:1 Raw'})
                  </button>
                )}

                {(user || openWorkspaceSession) && (
                  <div className="pt-2 border-t border-neutral-200 dark:border-neutral-800 space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="truncate font-medium text-black dark:text-white">
                        {user?.email || 'Live Preview Session'}
                      </span>
                      {user ? (
                        <button
                          type="button"
                          onClick={() => setIsAccountModalOpen(true)}
                          className="text-neutral-500 hover:text-black dark:hover:text-white underline cursor-pointer shrink-0"
                        >
                          Switch
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setIsAccountModalOpen(true)}
                          className="text-[10px] font-mono text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer shrink-0"
                        >
                          Preview
                        </button>
                      )}
                    </div>
                    <div className="flex items-center justify-between text-[10px] text-neutral-500">
                      <span className="truncate">
                        {!IS_PUBLIC_DEMO && db && user
                          ? 'Google Cloud Sync'
                          : user
                          ? 'Google Session'
                          : 'Browser Session'}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          void handleSignOut();
                        }}
                        className="inline-flex items-center gap-1 hover:text-black dark:hover:text-white cursor-pointer shrink-0"
                      >
                        <LogOut className="w-2.5 h-2.5" />
                        <span>{user ? 'Sign out' : 'Home'}</span>
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </aside>

        {/* Minimal Spacious Main Canvas */}
        <main className="flex-1 min-w-0 max-w-6xl w-full mx-auto px-4 sm:px-8 py-6 sm:py-8 space-y-6">
          <div
            role="note"
            className="rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/50 px-3.5 py-2 text-xs font-medium text-emerald-950 dark:text-emerald-100"
          >
            Free beta. Orders you upload are private to your account, and you can export or delete them anytime.
          </div>
          {/* Minimal Page Header */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-neutral-200 dark:border-neutral-800">
            <div>
              <h1 className="text-lg sm:text-xl font-semibold tracking-tight text-black dark:text-white font-display">
                {activeTab === 'overview' && 'Store Overview'}
                {activeTab === 'customers' && 'Customers'}
                {activeTab === 'pincode' && `Delivery ${currencyCfg.postalLabel}s`}
                {activeTab === 'data' && 'Orders'}
                {activeTab === 'rules' && 'Store Settings'}
              </h1>
              <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                {profile.storeName} ·{' '}
                <span className="font-mono font-semibold text-blue-600 dark:text-blue-400">
                  {biAnalysis.summary.totalOrders.toLocaleString()}
                </span>{' '}
                orders · {currencyCfg.countryRegion} ({currencyCfg.code}) ·{' '}
                <button
                  type="button"
                  onClick={() => setActiveTab('rules')}
                  className="underline hover:text-black dark:hover:text-white cursor-pointer"
                >
                  {operatorSession.operatorName} ({rolePermissions.label})
                </button>
              </p>
            </div>

            {/* Contextual Per-Tab Header Controls */}
            <div className="flex flex-wrap items-center gap-2">
              {activeTab === 'overview' && (
                <>
                  {/* Minimal Date Filter */}
                  <div className="flex items-center border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-0.5 rounded-lg text-xs">
                    {(
                      [
                        { id: 'all', label: 'All' },
                        { id: '30d', label: '30d' },
                        { id: '7d', label: '7d' },
                      ] as const
                    ).map((w) => (
                      <button
                        key={w.id}
                        type="button"
                        onClick={() => setBiDateSlicer(w.id)}
                        className={`px-2.5 py-1 font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                          biDateSlicer === w.id
                            ? 'bg-black text-white dark:bg-white dark:text-black'
                            : 'text-neutral-500 dark:text-neutral-400 hover:text-black dark:hover:text-white'
                        }`}
                      >
                        {w.label}
                      </button>
                    ))}
                  </div>

                  {/* Minimal Payment Mode Filter */}
                  <div className="flex items-center border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-0.5 rounded-lg text-xs">
                    {(
                      [
                        { id: 'ALL', label: 'All' },
                        { id: 'PREPAID', label: currencyCfg.prepaidRailLabel },
                        { id: 'COD', label: 'COD' },
                      ] as const
                    ).map((pm) => (
                      <button
                        key={pm.id}
                        type="button"
                        onClick={() => setBiPaySlicer(pm.id)}
                        className={`px-2.5 py-1 font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                          biPaySlicer === pm.id
                            ? 'bg-black text-white dark:bg-white dark:text-black'
                            : 'text-neutral-500 dark:text-neutral-400 hover:text-black dark:hover:text-white'
                        }`}
                      >
                        {pm.label}
                      </button>
                    ))}
                  </div>

                  {hasActiveBiSlicer && (
                    <button
                      type="button"
                      onClick={resetBiSlicers}
                      className="px-2.5 py-1 text-xs font-medium text-black dark:text-white underline cursor-pointer whitespace-nowrap"
                    >
                      Reset
                    </button>
                  )}
                </>
              )}

              {activeTab === 'data' && (
                <>
                  <button
                    type="button"
                    onClick={openConnectorsIfAllowed}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] hover:bg-neutral-50 dark:hover:bg-neutral-900 text-black dark:text-white rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Webhook className="w-3.5 h-3.5" />
                    <span>Live Sync</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsIntakeModalOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-black text-white hover:bg-neutral-800 dark:bg-white dark:text-black dark:hover:bg-neutral-200 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Orders</span>
                  </button>
                </>
              )}

              {activeTab === 'rules' && (
                <>
                  <button
                    type="button"
                    onClick={openConnectorsIfAllowed}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] hover:bg-neutral-50 dark:hover:bg-neutral-900 text-black dark:text-white rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Webhook className="w-3.5 h-3.5" />
                    <span>Store Sync</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsTutorialOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] hover:bg-neutral-50 dark:hover:bg-neutral-900 text-black dark:text-white rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <BookOpen className="w-3.5 h-3.5" />
                    <span>Quick Guide</span>
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Feedback Banners */}
          {sessionError && (
            <div className="flex items-center justify-between gap-4 border border-red-300 dark:border-red-900 bg-red-50/70 dark:bg-red-950/30 px-4 py-2.5 text-xs text-[#EF4444] dark:text-red-300 rounded-lg">
              <span>{sessionError}</span>
              <button
                type="button"
                onClick={() => setIsAccountModalOpen(true)}
                className="underline font-medium text-black dark:text-white cursor-pointer whitespace-nowrap"
              >
                Manage Account
              </button>
            </div>
          )}

          {isProcessingCsv && (
            <div className="flex items-center justify-between gap-4 border border-blue-200 dark:border-blue-900 bg-blue-50/70 dark:bg-blue-950/30 px-4 py-2.5 text-xs text-blue-900 dark:text-blue-200 rounded-lg">
              <span>Checking and cleaning your CSV file...</span>
            </div>
          )}

          {datasetNotice && (
            <div className="flex items-center justify-between gap-4 border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 px-4 py-2.5 text-xs text-amber-950 dark:text-amber-200 rounded-lg">
              <span>{datasetNotice}</span>
              <button
                type="button"
                onClick={() => setDatasetNotice(null)}
                className="underline font-medium text-black dark:text-white cursor-pointer whitespace-nowrap"
              >
                Dismiss
              </button>
            </div>
          )}

          {uploadError && (
            <div className="flex items-center justify-between gap-4 border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#111113] px-4 py-2.5 text-xs text-[#EF4444] dark:text-red-400 rounded-lg">
              <span>{uploadError}</span>
              <button
                type="button"
                onClick={() => setUploadError(null)}
                className="underline font-medium text-black dark:text-white cursor-pointer whitespace-nowrap"
              >
                Dismiss
              </button>
            </div>
          )}

          {operatorSession.role === 'viewer' && (
            <div className="flex items-center justify-between gap-4 border border-neutral-300 dark:border-neutral-700 bg-neutral-100/70 dark:bg-neutral-900/60 px-4 py-2 text-xs text-neutral-700 dark:text-neutral-300 rounded-lg">
              <span>
                Read-Only Viewer Role ({operatorSession.operatorName}): dashboards and CSV/PDF exports are enabled; order edits, rules, and data purge are restricted.
              </span>
              <button
                type="button"
                onClick={() => setActiveTab('rules')}
                className="underline font-medium text-black dark:text-white cursor-pointer whitespace-nowrap"
              >
                View Team Role
              </button>
            </div>
          )}

          {statusBanner && (
            <div className="flex items-center justify-between gap-4 border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] px-4 py-2.5 text-xs text-black dark:text-white rounded-lg">
              <span className="font-mono">{statusBanner}</span>
              <button
                type="button"
                onClick={() => setStatusBanner(null)}
                className="text-neutral-500 hover:text-black dark:hover:text-white cursor-pointer whitespace-nowrap"
              >
                Close
              </button>
            </div>
          )}

          {/* TAB 1: OVERVIEW */}
          {activeTab === 'overview' && (
            <div className="space-y-6">
              {activeRawOrders.length === 0 && (
                <section className="border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] rounded-xl p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
                  <div className="space-y-1.5 max-w-xl">
                    <h2 className="text-base font-semibold text-black dark:text-white font-display">
                      No store orders loaded yet
                    </h2>
                    <p className="text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
                      Upload your Shopify, WooCommerce, or custom store CSV, paste order rows from Excel, or enter an order manually. All validation, cleaning, and risk scoring runs locally in your browser.
                    </p>
                  </div>
                  <div className="flex flex-col items-start lg:items-end gap-2.5 shrink-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={openCsvFilePicker}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-black text-white hover:bg-neutral-800 dark:bg-white dark:text-black dark:hover:bg-neutral-200 rounded-lg cursor-pointer whitespace-nowrap"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        <span>Upload Orders CSV</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsIntakeModalOpen(true)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] hover:bg-neutral-50 dark:hover:bg-neutral-900 text-black dark:text-white rounded-lg cursor-pointer whitespace-nowrap"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Add / Paste Orders</span>
                      </button>
                      <button
                        type="button"
                        onClick={openConnectorsIfAllowed}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] hover:bg-neutral-50 dark:hover:bg-neutral-900 text-black dark:text-white rounded-lg cursor-pointer whitespace-nowrap"
                      >
                        <Webhook className="w-3.5 h-3.5" />
                        <span>Live Store Sync &amp; NDR</span>
                      </button>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-neutral-500">
                      <span>Optional demo:</span>
                      <button
                        type="button"
                        onClick={() => handleLoadSampleDataset(false)}
                        className="underline hover:text-black dark:hover:text-white cursor-pointer"
                      >
                        Load 70 Demo Orders
                      </button>
                      <span>·</span>
                      <button
                        type="button"
                        onClick={() => handleLoadSampleDataset(true)}
                        className="underline hover:text-black dark:hover:text-white cursor-pointer"
                      >
                        Load 73 + Shared Ring
                      </button>
                      <span>·</span>
                      <button
                        type="button"
                        onClick={handleLoadMessyDemoCsv}
                        className="underline hover:text-black dark:hover:text-white cursor-pointer"
                      >
                        Load Messy CSV Demo
                      </button>
                      <span>·</span>
                      <button
                        type="button"
                        onClick={() => setIsTutorialOpen(true)}
                        className="underline hover:text-black dark:hover:text-white cursor-pointer"
                      >
                        View Quick Tutorial
                      </button>
                    </div>
                  </div>
                </section>
              )}

              {/* Row 1: 4 Simple Store KPIs (No minus signs, everyday e-commerce terms) */}
              <section
                aria-label="Key Store Metrics"
                className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-neutral-200 dark:divide-neutral-800 border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] rounded-xl overflow-hidden"
              >
                <div className="p-5">
                  <div className="text-xs text-neutral-500 dark:text-neutral-400">
                    Total Sales (GMV)
                  </div>
                  <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-blue-600 dark:text-blue-400">
                    {formatCurrency(biSalesMetrics.grossSales)}
                  </div>
                  <div className="mt-1.5 text-xs text-neutral-500 dark:text-neutral-400 font-mono">
                    <span className="font-semibold text-black dark:text-white">
                      {biAnalysis.summary.totalOrders.toLocaleString()}
                    </span>{' '}
                    orders · AOV{' '}
                    <span className="font-semibold text-blue-600 dark:text-blue-400">
                      {formatCurrency(biSalesMetrics.averageOrderValue)}
                    </span>
                    {biAnalysis.summary.excludedHighValueOrders > 0 ? (
                      <>
                        {' '}
                        · {biAnalysis.summary.excludedHighValueOrders} order
                        {biAnalysis.summary.excludedHighValueOrders === 1 ? '' : 's'} above{' '}
                        {currencyCode === 'INR' ? '₹1 crore' : formatCurrency(10_000_000)} (
                        {formatCurrency(biAnalysis.summary.excludedHighValueSum)}) included at full value
                      </>
                    ) : null}
                  </div>
                </div>

                <div className="p-5">
                  <div className="text-xs text-neutral-500 dark:text-neutral-400">
                    Delivered Sales
                  </div>
                  <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-[#16A34A] dark:text-emerald-400">
                    {formatCurrency(biSalesMetrics.netRealizedSales)}
                  </div>
                  <div className="mt-1.5 text-xs text-neutral-500 dark:text-neutral-400 font-mono">
                    <span className="font-semibold text-[#16A34A] dark:text-emerald-400">
                      {(biAnalysis.summary.totalOrders > 0 ? biSalesMetrics.netRetentionPct : 0).toFixed(1)}%
                    </span>{' '}
                    of sales ·{' '}
                    <span className="font-semibold text-[#16A34A] dark:text-emerald-400">
                      {biAnalysis.summary.deliveredOrders.toLocaleString()}
                    </span>{' '}
                    delivered
                  </div>
                </div>

                <div className="p-5">
                  <div className="text-xs text-neutral-500 dark:text-neutral-400">
                    Returns &amp; RTO Value
                  </div>
                  <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-[#EF4444] dark:text-red-400">
                    {formatCurrency(biSalesMetrics.lostToRto + biSalesMetrics.lostToReturns)}
                  </div>
                  <div className="mt-1.5 text-xs text-neutral-500 dark:text-neutral-400 font-mono">
                    <span className="font-semibold text-[#EF4444] dark:text-red-400">
                      {biAnalysis.summary.returnOrders.toLocaleString()}
                    </span>{' '}
                    returns ·{' '}
                    <span className="font-semibold text-amber-600 dark:text-amber-400">
                      {biAnalysis.summary.rtoOrders.toLocaleString()}
                    </span>{' '}
                    RTO
                    {biAnalysis.summary.cancelledOrders > 0 ? (
                      <>
                        {' '}
                        ·{' '}
                        <span className="font-semibold text-neutral-600 dark:text-neutral-300">
                          {biAnalysis.summary.cancelledOrders.toLocaleString()}
                        </span>{' '}
                        cancelled
                      </>
                    ) : null}
                  </div>
                </div>

                <div className="p-5">
                  <div className="text-xs text-neutral-500 dark:text-neutral-400">
                    Estimated Savings
                  </div>
                  <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-[#16A34A] dark:text-emerald-400">
                    {formatCurrency(biMarketPulse.projectedNetProfitUplift)}
                  </div>
                  <div className="mt-1.5 text-xs text-neutral-500 dark:text-neutral-400 font-mono">
                    <span className="font-semibold text-amber-600 dark:text-amber-400">
                      {biMarketPulse.preventedRtoOrdersCount}
                    </span>{' '}
                    RTO orders avoidable
                    {biMarketPulse.preventedReturnOrdersCount > 0 ? (
                      <>
                        {' '}
                        ·{' '}
                        <span className="font-semibold text-amber-600 dark:text-amber-400">
                          {biMarketPulse.preventedReturnOrdersCount}
                        </span>{' '}
                        returns
                      </>
                    ) : null}
                  </div>
                </div>
              </section>

              {/* Row 2: Clean Revenue Chart + Order Summary */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-stretch">
                <div className="lg:col-span-2 flex flex-col">
                  <SalesRevenueChart
                    orders={biAnalysis.orders}
                    formatCurrency={formatCurrency}
                    prepaidLabel={currencyCfg.prepaidRailLabel}
                    theme={theme}
                    currencyCode={currencyCode}
                    convertSampleRates={convertSampleRates}
                  />
                </div>

                <div className="border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] rounded-xl p-5 flex flex-col justify-between space-y-5">
                  <div className="space-y-4">
                    <div className="flex items-center justify-between pb-3 border-b border-neutral-200 dark:border-neutral-800">
                      <h2 className="text-sm font-semibold text-black dark:text-white">
                        Order Summary
                      </h2>
                      <span className="text-xs font-mono font-semibold text-blue-600 dark:text-blue-400">
                        {biAnalysis.summary.totalOrders.toLocaleString()} orders
                      </span>
                    </div>

                    <div className="divide-y divide-neutral-200 dark:divide-neutral-800 text-xs">
                      {[
                        {
                          label: 'Delivered Orders',
                          count: biAnalysis.summary.deliveredOrders,
                          color: 'text-[#16A34A] dark:text-emerald-400',
                        },
                        {
                          label: 'Returned Orders',
                          count: biAnalysis.summary.returnOrders,
                          color: 'text-[#EF4444] dark:text-red-400',
                        },
                        {
                          label: 'RTO Orders (Undelivered)',
                          count: biAnalysis.summary.rtoOrders,
                          color: 'text-amber-600 dark:text-amber-400',
                        },
                        {
                          label: 'Cancelled Orders',
                          count: biAnalysis.summary.cancelledOrders,
                          color: 'text-neutral-500 dark:text-neutral-400',
                        },
                      ].map((row) => {
                        const pct =
                          (row.count / Math.max(biAnalysis.summary.totalOrders, 1)) * 100;
                        return (
                          <div
                            key={row.label}
                            className="py-2 flex items-center justify-between"
                          >
                            <span className="text-neutral-500 dark:text-neutral-400">{row.label}</span>
                            <span className={`font-mono tabular-nums font-semibold ${row.color}`}>
                              {row.count.toLocaleString()} ({pct.toFixed(1)}%)
                            </span>
                          </div>
                        );
                      })}
                      <div className="py-2 flex items-center justify-between bg-neutral-50/70 dark:bg-neutral-900/40 px-2 -mx-2 rounded">
                        <span className="text-neutral-500 dark:text-neutral-400">
                          Refunded Orders
                        </span>
                        <span className="font-mono tabular-nums font-semibold text-[#EF4444] dark:text-red-400">
                          {biAnalysis.summary.refundOrders.toLocaleString()} ({formatCurrency(biAnalysis.summary.refundValue)})
                        </span>
                      </div>
                    </div>

                    <div className="pt-2">
                      <div className="text-xs font-medium text-black dark:text-white mb-2">
                        Top Return Reasons
                      </div>
                      {biAnalysis.returnReasons.length === 0 ? (
                        <div className="text-xs text-neutral-500">No returns recorded.</div>
                      ) : (
                        <div className="space-y-2 text-xs">
                          {biAnalysis.returnReasons.slice(0, 3).map((item) => (
                            <div
                              key={item.reason}
                              className="flex items-center justify-between text-neutral-500 dark:text-neutral-400"
                            >
                              <span className="truncate">{item.reason}</span>
                              <span className="font-mono tabular-nums">
                                <span className="font-semibold text-amber-600 dark:text-amber-400">
                                  {item.count}
                                </span>{' '}
                                ·{' '}
                                <span className="font-semibold text-[#EF4444] dark:text-red-400">
                                  {formatCurrency(item.value)}
                                </span>
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="pt-3 border-t border-neutral-200 dark:border-neutral-800 flex items-center justify-between text-xs">
                    <span className="text-neutral-500 font-mono">
                      <span className="font-semibold text-blue-600 dark:text-blue-400">
                        {biSalesMetrics.prepaidSharePct.toFixed(1)}%
                      </span>{' '}
                      {currencyCfg.prepaidRailLabel} ·{' '}
                      <span className="font-semibold text-amber-600 dark:text-amber-400">
                        {biSalesMetrics.codSharePct.toFixed(1)}%
                      </span>{' '}
                      COD
                    </span>
                    <button
                      type="button"
                      onClick={() => setActiveTab('pincode')}
                      className="font-medium text-black dark:text-white hover:underline cursor-pointer"
                    >
                      View {currencyCfg.postalLabel}s
                    </button>
                  </div>
                </div>
              </div>

              {/* Row 3: Quick Store Tables */}
              <section className="border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] rounded-xl overflow-hidden">
                <div className="px-5 py-4 border-b border-neutral-200 dark:border-neutral-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="flex items-center border border-neutral-200 dark:border-neutral-800 bg-neutral-100 dark:bg-neutral-900 p-0.5 rounded-lg text-xs">
                      <button
                        type="button"
                        onClick={() => setOverviewTableMode('buyers')}
                        className={`px-3 py-1 font-medium rounded-md transition-colors cursor-pointer ${
                          overviewTableMode === 'buyers'
                            ? 'bg-black text-white dark:bg-white dark:text-black'
                            : 'text-neutral-500 dark:text-neutral-400 hover:text-black dark:hover:text-white'
                        }`}
                      >
                        High Risk Customers ({biAnalysis.summary.highRiskCustomers})
                      </button>
                      <button
                        type="button"
                        onClick={() => setOverviewTableMode('transactions')}
                        className={`px-3 py-1 font-medium rounded-md transition-colors cursor-pointer ${
                          overviewTableMode === 'transactions'
                            ? 'bg-black text-white dark:bg-white dark:text-black'
                            : 'text-neutral-500 dark:text-neutral-400 hover:text-black dark:hover:text-white'
                        }`}
                      >
                        Recent Orders
                      </button>
                      <button
                        type="button"
                        onClick={() => setOverviewTableMode('zones')}
                        className={`px-3 py-1 font-medium rounded-md transition-colors cursor-pointer ${
                          overviewTableMode === 'zones'
                            ? 'bg-black text-white dark:bg-white dark:text-black'
                            : 'text-neutral-500 dark:text-neutral-400 hover:text-black dark:hover:text-white'
                        }`}
                      >
                        Top {currencyCfg.postalLabel}s
                      </button>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      setActiveTab(
                        overviewTableMode === 'buyers'
                          ? 'customers'
                          : overviewTableMode === 'transactions'
                          ? 'data'
                          : 'pincode'
                      )
                    }
                    className="text-xs font-medium text-neutral-500 hover:text-black dark:hover:text-white cursor-pointer"
                  >
                    See All
                  </button>
                </div>

                {overviewTableMode === 'buyers' ? (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-neutral-200 dark:border-neutral-800 text-neutral-500 dark:text-neutral-400">
                          <th className="py-3 px-5 font-medium">Customer</th>
                          <th className="py-3 px-4 font-medium text-right">Orders</th>
                          <th className="py-3 px-4 font-medium text-right">Returns</th>
                          <th className="py-3 px-4 font-medium text-right">Refund Amount</th>
                          <th className="py-3 px-4 font-medium text-right">Risk Score</th>
                          <th className="py-3 px-4 font-medium">Return History</th>
                          <th className="py-3 px-4 font-medium">Next Step</th>
                          <th className="py-3 px-5 font-medium text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                        {biAnalysis.customers.length === 0 ? (
                          <tr>
                            <td colSpan={8} className="py-8 text-center text-neutral-500 dark:text-neutral-400">
                              No customer data loaded yet. Upload a CSV or add orders to view customer risk scores.
                            </td>
                          </tr>
                        ) : (
                          biAnalysis.customers.slice(0, 6).map((cust) => {
                          const rev = reviewsMap[cust.customerId];
                          const recommendation = rev
                            ? `Saved: ${DECISION_LABELS[rev.decision]}`
                            : cust.riskLevel === 'High'
                            ? 'Confirm on WhatsApp or take Prepaid'
                            : cust.riskLevel === 'Medium'
                            ? 'Check item before refund'
                            : 'Ship normally';

                          return (
                            <tr
                              key={cust.customerId}
                              className="hover:bg-neutral-50 dark:hover:bg-neutral-900/40 transition-colors"
                            >
                              <td className="py-3 px-5 font-mono font-medium text-black dark:text-white">
                                {cust.customerId}
                              </td>
                              <td className="py-3 px-4 font-mono tabular-nums text-right text-blue-600 dark:text-blue-400">
                                {cust.orders}
                              </td>
                              <td className="py-3 px-4 font-mono tabular-nums text-right text-amber-600 dark:text-amber-400">
                                {cust.returns} ({(cust.returnRate * 100).toFixed(1)}%)
                              </td>
                              <td className="py-3 px-4 font-mono tabular-nums text-right font-semibold text-[#EF4444] dark:text-red-400">
                                {formatCurrency(cust.refundValue)}
                              </td>
                              <td className="py-3 px-4 font-mono tabular-nums text-right font-semibold">
                                <span
                                  className={
                                    cust.riskLevel === 'High'
                                      ? 'text-[#EF4444] dark:text-red-400'
                                      : cust.riskLevel === 'Medium'
                                      ? 'text-amber-600 dark:text-amber-400'
                                      : 'text-[#16A34A] dark:text-emerald-400'
                                  }
                                >
                                  {cust.riskScore} ({cust.riskLevel})
                                </span>
                              </td>
                              <td className="py-3 px-4 text-neutral-500 dark:text-neutral-400 max-w-xs truncate">
                                {cust.riskReasons}
                              </td>
                              <td className="py-3 px-4 text-black dark:text-neutral-200">
                                {recommendation}
                              </td>
                              <td className="py-3 px-5 text-right">
                                <button
                                  onClick={() => setSelectedCustomerForReview(cust)}
                                  className="px-2.5 py-1 text-xs font-medium border border-neutral-200 dark:border-neutral-800 hover:border-black dark:hover:border-white text-black dark:text-white rounded-md transition-colors cursor-pointer"
                                >
                                  View
                                </button>
                              </td>
                            </tr>
                          );
                        })
                        )}
                      </tbody>
                    </table>
                  </div>
                ) : overviewTableMode === 'transactions' ? (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-neutral-200 dark:border-neutral-800 text-neutral-500 dark:text-neutral-400">
                          <th className="py-3 px-5 font-medium">Order ID</th>
                          <th className="py-3 px-4 font-medium">Order Date</th>
                          <th className="py-3 px-4 font-medium">Customer</th>
                          <th className="py-3 px-4 font-medium">Payment Mode</th>
                          <th className="py-3 px-4 font-medium text-right">Order Value</th>
                          <th className="py-3 px-5 font-medium">Order Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                        {biAnalysis.orders.length === 0 ? (
                          <tr>
                            <td colSpan={6} className="py-8 text-center text-neutral-500 dark:text-neutral-400">
                              No orders loaded yet. Upload a CSV or add an order to populate this table.
                            </td>
                          </tr>
                        ) : (
                          biAnalysis.orders.slice(0, 6).map((ord) => {
                          const isLoss =
                            ord.orderStatus.trim().toLowerCase() === 'rto' ||
                            ord.returnFlag ||
                            ord.refundFlag;
                          const isCod = isCodPayment(ord.paymentMode);
                          return (
                            <tr
                              key={ord.orderId}
                              className="hover:bg-neutral-50 dark:hover:bg-neutral-900/40 transition-colors"
                            >
                              <td className="py-3 px-5 font-mono font-medium text-black dark:text-white">
                                {ord.orderId}
                              </td>
                              <td className="py-3 px-4 font-mono text-neutral-500 dark:text-neutral-400">
                                {ord.orderDate}
                              </td>
                              <td className="py-3 px-4 font-mono text-black dark:text-neutral-200">
                                {ord.customerId}
                              </td>
                              <td className="py-3 px-4 font-mono">
                                <span
                                  className={
                                    isCod
                                      ? 'text-amber-600 dark:text-amber-400'
                                      : 'text-blue-600 dark:text-blue-400'
                                  }
                                >
                                  {ord.paymentMode}
                                </span>
                              </td>
                              <td className="py-3 px-4 font-mono tabular-nums text-right font-semibold">
                                <span
                                  className={
                                    isLoss
                                      ? 'text-[#EF4444] dark:text-red-400'
                                      : 'text-[#16A34A] dark:text-emerald-400'
                                  }
                                >
                                  {formatCurrency(ord.orderValue)}
                                </span>
                              </td>
                              <td className="py-3 px-5 text-neutral-600 dark:text-neutral-300">
                                {ord.orderStatus}
                              </td>
                            </tr>
                          );
                        })
                        )}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-neutral-200 dark:border-neutral-800 text-neutral-500 dark:text-neutral-400">
                          <th className="py-3 px-5 font-medium">{currencyCfg.postalLabel}</th>
                          <th className="py-3 px-4 font-medium text-right">Orders</th>
                          <th className="py-3 px-4 font-medium text-right">RTO Orders</th>
                          <th className="py-3 px-4 font-medium text-right">RTO %</th>
                          <th className="py-3 px-5 font-medium">Next Step</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                        {biAnalysis.pincodes.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="py-8 text-center text-neutral-500 dark:text-neutral-400">
                              No {currencyCfg.postalLabel.toLowerCase()} data loaded yet. Upload orders to track zone RTO rates.
                            </td>
                          </tr>
                        ) : (
                          biAnalysis.pincodes.slice(0, 6).map((pin) => {
                          const rtoPct = pin.rtoRate * 100;
                          const isElevated = rtoPct >= profile.rtoAlertThreshold;
                          return (
                            <tr
                              key={pin.pincode}
                              className="hover:bg-neutral-50 dark:hover:bg-neutral-900/40 transition-colors"
                            >
                              <td className="py-3 px-5 font-mono font-medium text-black dark:text-white">
                                {pin.pincode}
                              </td>
                              <td className="py-3 px-4 font-mono tabular-nums text-right text-blue-600 dark:text-blue-400">
                                {pin.orders}
                              </td>
                              <td className="py-3 px-4 font-mono tabular-nums text-right font-semibold text-[#EF4444] dark:text-red-400">
                                {pin.rtoOrders}
                              </td>
                              <td className="py-3 px-4 font-mono tabular-nums text-right font-semibold">
                                <span
                                  className={
                                    isElevated
                                      ? 'text-[#EF4444] dark:text-red-400'
                                      : rtoPct > 0
                                      ? 'text-amber-600 dark:text-amber-400'
                                      : 'text-[#16A34A] dark:text-emerald-400'
                                  }
                                >
                                  {rtoPct.toFixed(1)}%
                                </span>
                              </td>
                              <td className="py-3 px-5 text-neutral-600 dark:text-neutral-300">
                                {isElevated ? 'Confirm COD before dispatch' : 'Ship normally'}
                              </td>
                            </tr>
                          );
                        })
                        )}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              {/* Row 4: Optional Calculators & Trend Reports */}
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => setShowProfitSimulator((prev) => !prev)}
                  className="px-3.5 py-2 text-xs font-medium border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] hover:bg-neutral-50 dark:hover:bg-neutral-900 text-black dark:text-white rounded-lg transition-colors cursor-pointer"
                >
                  {showProfitSimulator
                    ? 'Hide Shipping Cost & Profit Calculator'
                    : 'Shipping Cost & Profit Calculator'}
                </button>
                <button
                  type="button"
                  onClick={() => setShowDeepDiveCharts((prev) => !prev)}
                  className="px-3.5 py-2 text-xs font-medium border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] hover:bg-neutral-50 dark:hover:bg-neutral-900 text-black dark:text-white rounded-lg transition-colors cursor-pointer"
                >
                  {showDeepDiveCharts
                    ? 'Hide Weekly RTO & Prepaid vs COD Report'
                    : 'Weekly RTO & Prepaid vs COD Report'}
                </button>
              </div>

              {showProfitSimulator && (
                <MarketKpiCommandCenter
                  orders={biAnalysis.orders}
                  customers={biAnalysis.customers}
                  pincodes={biAnalysis.pincodes}
                  summary={biAnalysis.summary}
                  formatCurrency={formatCurrency}
                  currencySymbol={currencyCfg.symbol.trim()}
                  postalLabel={currencyCfg.postalLabel}
                  prepaidLabel={currencyCfg.prepaidRailLabel}
                  onExportPincodeBlocklist={(rtoCutoff) => {
                    downloadPincodeBlocklistCsv(
                      biAnalysis.pincodes,
                      rtoCutoff,
                      currencyCfg.prepaidRailLabel
                    );
                  }}
                  onExportWhatsappQueue={(codRiskCutoff, rtoCutoff) => {
                    downloadWhatsappConfirmationQueueCsv(
                      biAnalysis.orders,
                      biAnalysis.customers,
                      biAnalysis.pincodes,
                      codRiskCutoff,
                      rtoCutoff,
                      currencyCode,
                      convertSampleRates
                    );
                  }}
                  onExportAdSuppression={(highRiskCutoff) => {
                    downloadAdSuppressionListCsv(
                      biAnalysis.customers,
                      highRiskCutoff,
                      currencyCode,
                      convertSampleRates
                    );
                  }}
                />
              )}

              {showDeepDiveCharts && (
                <div className="space-y-5">
                  <WeeklyRtoTrendChart
                    orders={biAnalysis.orders}
                    rtoAlertThreshold={profile.rtoAlertThreshold || 20}
                    theme={theme}
                  />
                  <AnalystCohortMatrix
                    orders={biAnalysis.orders}
                    customers={biAnalysis.customers}
                    formatCurrency={formatCurrency}
                    prepaidLabel={currencyCfg.prepaidRailLabel}
                  />
                </div>
              )}
            </div>
          )}

          {/* TAB 2: CUSTOMERS */}
          {activeTab === 'customers' && (
            <div className="space-y-6">
              {/* Row 1: 4 Simple Customer KPIs */}
              <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-neutral-200 dark:divide-neutral-800 border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] rounded-xl overflow-hidden">
                <div className="p-5">
                  <div className="text-xs text-neutral-500 dark:text-neutral-400">
                    Total Customers
                  </div>
                  <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-blue-600 dark:text-blue-400">
                    {analysis.customers.length.toLocaleString()}
                  </div>
                  <div className="mt-1.5 text-xs text-neutral-500 dark:text-neutral-400 font-mono">
                    <span className="font-semibold text-[#16A34A] dark:text-emerald-400">
                      {marketPulse.repeatCustomers.toLocaleString()}
                    </span>{' '}
                    repeat customers ({marketPulse.repeatPurchaseRatePct.toFixed(1)}%)
                  </div>
                </div>

                <div className="p-5">
                  <div className="text-xs text-neutral-500 dark:text-neutral-400">
                    High Risk Customers
                  </div>
                  <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-[#EF4444] dark:text-red-400">
                    {analysis.summary.highRiskCustomers.toLocaleString()}
                  </div>
                  <div className="mt-1.5 text-xs text-neutral-500 dark:text-neutral-400 font-mono">
                    <span className="font-semibold text-amber-600 dark:text-amber-400">
                      {analysis.summary.mediumRiskCustomers.toLocaleString()}
                    </span>{' '}
                    medium ·{' '}
                    <span className="font-semibold text-[#16A34A] dark:text-emerald-400">
                      {analysis.summary.lowRiskCustomers.toLocaleString()}
                    </span>{' '}
                    low
                  </div>
                </div>

                <div className="p-5">
                  <div className="text-xs text-neutral-500 dark:text-neutral-400">
                    Total Refund Amount
                  </div>
                  <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-[#EF4444] dark:text-red-400">
                    {formatCurrency(analysis.summary.refundValue)}
                  </div>
                  <div className="mt-1.5 text-xs text-neutral-500 dark:text-neutral-400 font-mono">
                    <span className="font-semibold text-[#EF4444] dark:text-red-400">
                      {analysis.summary.refundOrders.toLocaleString()}
                    </span>{' '}
                    refunds ·{' '}
                    <span className="font-semibold text-amber-600 dark:text-amber-400">
                      {analysis.summary.returnOrders.toLocaleString()}
                    </span>{' '}
                    returns
                  </div>
                </div>

                <div className="p-5">
                  <div className="text-xs text-neutral-500 dark:text-neutral-400">
                    Same Phone or Address
                  </div>
                  <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-amber-600 dark:text-amber-400">
                    {
                      analysis.customers.filter(
                        (c) =>
                          c.sharedPhoneAccounts.length > 0 ||
                          c.sharedAddressAccounts.length > 0
                      ).length
                    }
                  </div>
                  <div className="mt-1.5 text-xs text-neutral-500 dark:text-neutral-400">
                    <button
                      type="button"
                      onClick={() => setShowSharedGraph((prev) => !prev)}
                      className="font-medium text-black dark:text-white underline underline-offset-4 cursor-pointer"
                    >
                      {showSharedGraph ? 'Hide linked accounts' : 'View linked accounts'}
                    </button>
                  </div>
                </div>
              </section>

              {showSharedGraph && (
                <FinCrimeEntityGraph
                  customers={analysis.customers}
                  orders={analysis.orders}
                  theme={theme}
                  formatCurrency={formatCurrency}
                  postalLabel={currencyCfg.postalLabel}
                  piiMaskingEnabled={piiMaskingEnabled}
                  onSelectCustomer={(cust) => setSelectedCustomerForReview(cust)}
                  onSimulateSharedRing={() =>
                    activeRawOrders.length > 0
                      ? handleAddBatchOrders(
                          parseCsvToOrders(SHARED_CLUSTER_EXTENSION_CSV),
                          'Shared Phone/Address Demo'
                        )
                      : handleLoadSampleDataset(true)
                  }
                />
              )}

              {/* Row 2: Clean Filter Bar + Customers Table */}
              <div className="border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] rounded-xl overflow-hidden">
                <div className="px-5 py-4 border-b border-neutral-200 dark:border-neutral-800 flex flex-col md:flex-row md:items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex items-center border border-neutral-200 dark:border-neutral-800 bg-neutral-100 dark:bg-neutral-900 p-0.5 rounded-lg">
                      {(['ALL', 'High', 'Medium', 'Low'] as const).map((lvl) => {
                        const count =
                          lvl === 'ALL'
                            ? analysis.customers.length
                            : lvl === 'High'
                            ? analysis.summary.highRiskCustomers
                            : lvl === 'Medium'
                            ? analysis.summary.mediumRiskCustomers
                            : analysis.summary.lowRiskCustomers;
                        return (
                          <button
                            key={lvl}
                            onClick={() => setRiskFilter(lvl)}
                            className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                              riskFilter === lvl
                                ? 'bg-black text-white dark:bg-white dark:text-black'
                                : 'text-neutral-500 dark:text-neutral-400 hover:text-black dark:hover:text-white'
                            }`}
                          >
                            {lvl === 'ALL' ? `All (${count})` : `${lvl} (${count})`}
                          </button>
                        );
                      })}
                    </div>

                    <div className="flex items-center border border-neutral-200 dark:border-neutral-800 bg-neutral-100 dark:bg-neutral-900 p-0.5 rounded-lg">
                      {(
                        [
                          { id: 'all', label: 'All Views' },
                          { id: 'unreviewed_high', label: 'Unreviewed High' },
                          { id: 'rings', label: 'Identity Rings' },
                          { id: 'cod_restricted', label: 'Prepaid Only' },
                        ] as const
                      ).map((view) => (
                        <button
                          key={view.id}
                          type="button"
                          onClick={() => setCustomerSmartView(view.id)}
                          className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                            customerSmartView === view.id
                              ? 'bg-white text-black dark:bg-[#111113] dark:text-white shadow-xs'
                              : 'text-neutral-500 dark:text-neutral-400 hover:text-black dark:hover:text-white'
                          }`}
                        >
                          {view.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative min-w-[200px]">
                      <Search className="w-3.5 h-3.5 text-neutral-500 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={customerSearch}
                        onChange={(e) => setCustomerSearch(e.target.value)}
                        placeholder="Search customer, phone, address..."
                        className="w-full pl-8 pr-3 py-1.5 text-xs border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 text-black dark:text-white rounded-lg focus:outline-none focus:border-black dark:focus:border-white"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        downloadWhatsappConfirmationQueueCsv(
                          analysis.orders,
                          analysis.customers,
                          analysis.pincodes,
                          profile.highRiskThreshold || 50,
                          profile.rtoAlertThreshold || 20,
                          currencyCode,
                          convertSampleRates
                        );
                      }}
                      className="px-3 py-1.5 text-xs font-medium border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] hover:bg-neutral-50 dark:hover:bg-neutral-900 text-black dark:text-white rounded-lg cursor-pointer whitespace-nowrap transition-colors"
                    >
                      WhatsApp List CSV
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        downloadAdSuppressionListCsv(
                          analysis.customers,
                          profile.highRiskThreshold || 50,
                          currencyCode,
                          convertSampleRates
                        );
                      }}
                      className="px-3 py-1.5 text-xs font-medium border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] hover:bg-neutral-50 dark:hover:bg-neutral-900 text-black dark:text-white rounded-lg cursor-pointer whitespace-nowrap transition-colors"
                    >
                      Ad Exclusion CSV
                    </button>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900/50 text-neutral-500 dark:text-neutral-400">
                        <th className="py-3 px-5 font-medium">Customer</th>
                        {(
                          [
                            { key: 'orders', label: 'Orders' },
                            { key: 'returns', label: 'Returns' },
                            { key: 'refundValue', label: 'Refund Amount' },
                            { key: 'spend', label: 'Total Spend' },
                            { key: 'riskScore', label: 'Risk Score' },
                          ] as const
                        ).map((col) => (
                          <SortableHeaderCell
                            key={col.key}
                            label={col.label}
                            align="right"
                            active={customerSort.key === col.key}
                            direction={customerSort.key === col.key ? customerSort.dir : 'desc'}
                            onClick={() =>
                              setCustomerSort((prev) => ({
                                key: col.key,
                                dir:
                                  prev.key === col.key && prev.dir === 'desc'
                                    ? 'asc'
                                    : 'desc',
                              }))
                            }
                          />
                        ))}
                        <th className="py-3 px-4 font-medium">Next Step</th>
                        <th className="py-3 px-5 font-medium text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                      {filteredCustomers.length === 0 ? (
                        <tr>
                          <td
                            colSpan={8}
                            className="py-10 text-center text-neutral-500 dark:text-neutral-400"
                          >
                            {activeRawOrders.length === 0
                              ? 'No customers yet. Upload a CSV or load optional demo data to score customer risk.'
                              : 'No customers match your search.'}
                          </td>
                        </tr>
                      ) : (
                        filteredCustomers.slice(0, visibleCustomerLimit).map((cust) => {
                          const rev = reviewsMap[cust.customerId];
                          const recommendation = rev
                            ? `Saved: ${DECISION_LABELS[rev.decision]}`
                            : cust.riskLevel === 'High'
                            ? 'Confirm on WhatsApp or take Prepaid'
                            : cust.riskLevel === 'Medium'
                            ? 'Check item before refund'
                            : 'Safe to ship normally';

                          return (
                            <tr
                              key={cust.customerId}
                              className="hover:bg-neutral-50 dark:hover:bg-neutral-900/40 transition-colors"
                            >
                              <td className="py-3 px-5 font-mono font-medium text-black dark:text-white">
                                <div>{cust.customerId}</div>
                                <div className="text-[11px] font-normal text-neutral-500 dark:text-neutral-400">
                                  {maskAddress(cust.addresses[0] || 'None', piiMaskingEnabled)}
                                </div>
                              </td>
                              <td className="py-3 px-4 font-mono tabular-nums text-right text-blue-600 dark:text-blue-400">
                                {cust.orders}
                              </td>
                              <td className="py-3 px-4 font-mono tabular-nums text-right text-amber-600 dark:text-amber-400">
                                {cust.returns} ({(cust.returnRate * 100).toFixed(1)}%)
                              </td>
                              <td className="py-3 px-4 font-mono tabular-nums text-right font-semibold text-[#EF4444] dark:text-red-400">
                                {cust.refunds} ({formatCurrency(cust.refundValue)})
                              </td>
                              <td className="py-3 px-4 font-mono tabular-nums text-right text-blue-600 dark:text-blue-400">
                                {formatCurrency(cust.spend)}
                              </td>
                              <td className="py-3 px-4 font-mono tabular-nums text-right font-semibold">
                                <span
                                  className={
                                    cust.riskLevel === 'High'
                                      ? 'text-[#EF4444] dark:text-red-400'
                                      : cust.riskLevel === 'Medium'
                                      ? 'text-amber-600 dark:text-amber-400'
                                      : 'text-[#16A34A] dark:text-emerald-400'
                                  }
                                >
                                  {cust.riskScore} ({cust.riskLevel})
                                </span>
                              </td>
                              <td className="py-3 px-4">
                                <div className="font-medium text-black dark:text-white">
                                  {recommendation}
                                </div>
                                <div className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate max-w-xs">
                                  {cust.riskReasons}
                                </div>
                              </td>
                              <td className="py-3 px-5 text-right">
                                <button
                                  onClick={() => setSelectedCustomerForReview(cust)}
                                  className="px-2.5 py-1 text-xs font-medium border border-neutral-200 dark:border-neutral-800 hover:border-black dark:hover:border-white text-black dark:text-white rounded-md transition-colors cursor-pointer whitespace-nowrap"
                                >
                                  View
                                </button>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
                {filteredCustomers.length > visibleCustomerLimit && (
                  <div className="px-5 py-3 border-t border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900/50 flex items-center justify-between text-xs">
                    <span className="font-mono text-neutral-500 dark:text-neutral-400">
                      Showing {visibleCustomerLimit.toLocaleString()} of{' '}
                      {filteredCustomers.length.toLocaleString()} customers
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setVisibleCustomerLimit((prev) => prev + 500)}
                        className="px-3 py-1 font-mono font-medium border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] text-black dark:text-white rounded-md cursor-pointer"
                      >
                        Load 500 More
                      </button>
                      <button
                        type="button"
                        onClick={() => setVisibleCustomerLimit(filteredCustomers.length)}
                        className="px-3 py-1 font-mono text-neutral-500 dark:text-neutral-400 hover:text-black dark:hover:text-white cursor-pointer"
                      >
                        Show All ({filteredCustomers.length.toLocaleString()})
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 3: PINCODES */}
          {activeTab === 'pincode' && (
            <div className="space-y-6">
              {/* Row 1: 4 Simple Pincode KPIs */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-neutral-200 dark:divide-neutral-800 border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] rounded-xl overflow-hidden">
                <div className="p-5">
                  <div className="text-xs text-neutral-500 dark:text-neutral-400">
                    COD Order Share
                  </div>
                  <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-blue-600 dark:text-blue-400">
                    {(
                      (analysis.summary.codOrders /
                        Math.max(analysis.summary.totalOrders, 1)) *
                      100
                    ).toFixed(1)}
                    %
                  </div>
                  <div className="mt-1.5 text-xs text-neutral-500 dark:text-neutral-400 font-mono">
                    <span className="font-semibold text-black dark:text-white">
                      {analysis.summary.codOrders.toLocaleString()}
                    </span>{' '}
                    of {analysis.summary.totalOrders.toLocaleString()} orders
                  </div>
                </div>

                <div className="p-5">
                  <div className="text-xs text-neutral-500 dark:text-neutral-400">
                    COD RTO %
                  </div>
                  <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-amber-600 dark:text-amber-400">
                    {(
                      (analysis.summary.codRtoOrders /
                        Math.max(analysis.summary.codOrders, 1)) *
                      100
                    ).toFixed(1)}
                    %
                  </div>
                  <div className="mt-1.5 text-xs text-neutral-500 dark:text-neutral-400 font-mono">
                    <span className="font-semibold text-amber-600 dark:text-amber-400">
                      {analysis.summary.codRtoOrders.toLocaleString()}
                    </span>{' '}
                    COD RTO orders
                  </div>
                </div>

                <div className="p-5">
                  <div className="text-xs text-neutral-500 dark:text-neutral-400">
                    Highest RTO {currencyCfg.postalLabel}
                  </div>
                  <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-[#EF4444] dark:text-red-400">
                    {highestRiskZoneSelection.zone?.pincode || 'None'}
                  </div>
                  <div className="mt-1.5 text-xs text-neutral-500 dark:text-neutral-400 font-mono">
                    {highestRiskZoneSelection.zone
                      ? `${(highestRiskZoneSelection.zone.rtoRate * 100).toFixed(1)}% RTO (${highestRiskZoneSelection.zone.rtoOrders}/${highestRiskZoneSelection.zone.orders})`
                      : 'No data'}
                  </div>
                </div>

                <div className="p-5">
                  <div className="text-xs text-neutral-500 dark:text-neutral-400">
                    High RTO {currencyCfg.postalLabel}s
                  </div>
                  <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-[#EF4444] dark:text-red-400">
                    {
                      analysis.pincodes.filter(
                        (p) =>
                          p.orders >= MIN_PINCODE_SAMPLE &&
                          p.rtoRate * 100 >= profile.rtoAlertThreshold
                      ).length
                    }{' '}
                    <span className="text-neutral-400 font-normal">/ {analysis.pincodes.length}</span>
                  </div>
                  <div className="mt-1.5 text-xs text-neutral-500 dark:text-neutral-400">
                    <button
                      type="button"
                      onClick={() => setShowZoneMap((prev) => !prev)}
                      className="font-medium text-black dark:text-white underline underline-offset-4 cursor-pointer"
                    >
                      {showZoneMap ? 'Hide pincode map' : 'Show pincode map'}
                    </button>
                  </div>
                </div>
              </div>

              {showZoneMap && (
                <RegionalRiskHeatmap
                  pincodes={analysis.pincodes}
                  rtoAlertThreshold={profile.rtoAlertThreshold || 20}
                  postalLabel={currencyCfg.postalLabel}
                  prepaidRailLabel={currencyCfg.prepaidRailLabel}
                  theme={theme}
                  formatCurrency={formatCurrency}
                  onSimulateRtoSurge={handleSimulateRtoSurge}
                />
              )}

              {/* Row 2: Clean Pincodes Table */}
              <div className="border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] rounded-xl overflow-hidden">
                <div className="px-5 py-4 border-b border-neutral-200 dark:border-neutral-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold text-black dark:text-white">
                      {currencyCfg.postalLabel} Delivery &amp; RTO Report
                    </h2>
                    <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                      Delivery areas sorted by RTO rate (alert limit: {profile.rtoAlertThreshold}% RTO)
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex items-center border border-neutral-200 dark:border-neutral-800 rounded-lg p-0.5 text-xs">
                      {(
                        [
                          { id: 'ALL', label: 'All Pincodes' },
                          { id: 'RELIABLE_30', label: '30+ Orders (Reliable)' },
                          { id: 'HIGH_RTO', label: 'High RTO Only' },
                        ] as const
                      ).map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => setPincodeSampleFilter(f.id)}
                          className={`px-2.5 py-1 rounded-md font-medium cursor-pointer transition-colors ${
                            pincodeSampleFilter === f.id
                              ? 'bg-black text-white dark:bg-white dark:text-black'
                              : 'text-neutral-500 hover:text-black dark:hover:text-white'
                          }`}
                        >
                          {f.label}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowZoneMap((prev) => !prev)}
                      className={`px-3 py-1.5 text-xs font-medium border rounded-lg cursor-pointer whitespace-nowrap transition-colors ${
                        showZoneMap
                          ? 'bg-black text-white border-black dark:bg-white dark:text-black dark:border-white'
                          : 'border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-400 hover:text-black dark:hover:text-white'
                      }`}
                    >
                      {showZoneMap ? 'Hide Map' : 'Pincode Map'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        downloadPincodeBlocklistCsv(
                          analysis.pincodes,
                          profile.rtoAlertThreshold || 20,
                          currencyCfg.prepaidRailLabel
                        );
                      }}
                      className="px-3 py-1.5 text-xs font-medium border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] hover:bg-neutral-50 dark:hover:bg-neutral-900 text-black dark:text-white rounded-lg cursor-pointer whitespace-nowrap transition-colors"
                    >
                      Download Blocklist CSV
                    </button>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900/50 text-neutral-500 dark:text-neutral-400">
                        <th className="py-3 px-5 font-medium">{currencyCfg.postalLabel}</th>
                        {(
                          [
                            { key: 'orders', label: 'Orders' },
                            { key: 'codOrders', label: 'COD Orders' },
                            { key: 'rtoOrders', label: 'RTO Orders' },
                            { key: 'returnedOrders', label: 'Returns' },
                            { key: 'totalValue', label: `Total Sales (${currencyCfg.code})` },
                            { key: 'rtoRate', label: 'RTO %' },
                          ] as const
                        ).map((col) => (
                          <SortableHeaderCell
                            key={col.key}
                            label={col.label}
                            align="right"
                            active={pincodeSort.key === col.key}
                            direction={pincodeSort.key === col.key ? pincodeSort.dir : 'desc'}
                            onClick={() =>
                              setPincodeSort((prev) => ({
                                key: col.key,
                                dir:
                                  prev.key === col.key && prev.dir === 'desc'
                                    ? 'asc'
                                    : 'desc',
                              }))
                            }
                          />
                        ))}
                        <th className="py-3 px-5 font-medium">Next Step</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                      {sortedPincodes.length === 0 ? (
                        <tr>
                          <td
                            colSpan={8}
                            className="py-10 text-center text-neutral-500 dark:text-neutral-400"
                          >
                            {activeRawOrders.length === 0
                              ? `No ${currencyCfg.postalLabel.toLowerCase()}s yet. Upload a CSV or add orders to view zone RTO rates.`
                              : `No ${currencyCfg.postalLabel.toLowerCase()}s match this filter.`}
                          </td>
                        </tr>
                      ) : (
                        sortedPincodes.map((pin) => {
                        const rtoPct = pin.rtoRate * 100;
                        const isElevated = rtoPct >= profile.rtoAlertThreshold;
                        const codSharePct = Number(
                          ((pin.codOrders / Math.max(pin.orders, 1)) * 100).toFixed(1)
                        );

                        return (
                          <tr
                            key={pin.pincode}
                            className="hover:bg-neutral-50 dark:hover:bg-neutral-900/40 transition-colors"
                          >
                            <td className="py-3 px-5 font-mono font-medium text-black dark:text-white">
                              <div className="flex items-center gap-2">
                                <span>{pin.pincode}</span>
                                {pin.orders < 30 && (
                                  <span className="px-1.5 py-0.5 text-[10px] font-sans font-normal border border-neutral-200 dark:border-neutral-800 text-neutral-500 dark:text-neutral-400 rounded">
                                    Low Sample (&lt;30)
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="py-3 px-3.5 font-mono tabular-nums text-right text-blue-600 dark:text-blue-400">
                              {pin.orders}
                            </td>
                            <td className="py-3 px-3.5 font-mono tabular-nums text-right text-amber-600 dark:text-amber-400">
                              {pin.codOrders} ({codSharePct.toFixed(1)}%)
                            </td>
                            <td className="py-3 px-3.5 font-mono tabular-nums text-right font-semibold text-[#EF4444] dark:text-red-400">
                              {pin.rtoOrders}
                            </td>
                            <td className="py-3 px-3.5 font-mono tabular-nums text-right text-amber-600 dark:text-amber-400">
                              {pin.returnedOrders}
                            </td>
                            <td className="py-3 px-3.5 font-mono tabular-nums text-right text-blue-600 dark:text-blue-400">
                              {formatCurrency(pin.totalValue)}
                            </td>
                            <td className="py-3 px-3.5 font-mono tabular-nums text-right">
                              <span
                                className={`font-semibold ${
                                  isElevated
                                    ? 'text-[#EF4444] dark:text-red-400'
                                    : rtoPct > 0
                                    ? 'text-amber-600 dark:text-amber-400'
                                    : 'text-[#16A34A] dark:text-emerald-400'
                                }`}
                              >
                                {rtoPct.toFixed(1)}%
                              </span>
                            </td>
                            <td className="py-3 px-5 text-neutral-600 dark:text-neutral-300">
                              {isElevated
                                ? 'Confirm COD before dispatch'
                                : rtoPct > 0
                                ? `Offer ${currencyCfg.prepaidRailLabel} discount`
                                : 'Ship normally'}
                            </td>
                          </tr>
                        );
                      })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* TAB 4: ORDERS */}
          {activeTab === 'data' && (
            <div className="space-y-6">
              {/* Row 1: 3 Simple Order KPIs + Add/Upload Toggle */}
              <div className="grid grid-cols-1 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-neutral-200 dark:divide-neutral-800 border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] rounded-xl overflow-hidden">
                <div className="p-5">
                  <div className="text-xs text-neutral-500 dark:text-neutral-400">
                    Total Order Value
                  </div>
                  <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-blue-600 dark:text-blue-400">
                    {formatCurrency(filteredLedgerTotals.gross)}
                  </div>
                  <div className="mt-1.5 text-xs text-neutral-500 dark:text-neutral-400 font-mono">
                    <span className="font-semibold text-black dark:text-white">
                      {filteredOrders.length.toLocaleString()}
                    </span>{' '}
                    orders shown
                  </div>
                </div>

                <div className="p-5">
                  <div className="text-xs text-neutral-500 dark:text-neutral-400">
                    Delivered Order Value
                  </div>
                  <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-[#16A34A] dark:text-emerald-400">
                    {formatCurrency(filteredLedgerTotals.netInflow)}
                  </div>
                  <div className="mt-1.5 text-xs text-neutral-500 dark:text-neutral-400 font-mono">
                    <span className="font-semibold text-[#16A34A] dark:text-emerald-400">
                      {(
                        (filteredLedgerTotals.netInflow /
                          Math.max(filteredLedgerTotals.gross, 1)) *
                        100
                      ).toFixed(1)}
                      %
                    </span>{' '}
                    delivered
                  </div>
                </div>

                <div className="p-5">
                  <div className="text-xs text-neutral-500 dark:text-neutral-400">
                    Returns &amp; RTO Value
                  </div>
                  <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-[#EF4444] dark:text-red-400">
                    {formatCurrency(filteredLedgerTotals.lossOutflow)}
                  </div>
                  <div className="mt-1.5 text-xs text-neutral-500 dark:text-neutral-400 font-mono">
                    <span className="font-semibold text-[#EF4444] dark:text-red-400">
                      {(
                        (filteredLedgerTotals.lossOutflow /
                          Math.max(filteredLedgerTotals.gross, 1)) *
                        100
                      ).toFixed(1)}
                      %
                    </span>{' '}
                    returned or RTO
                  </div>
                </div>

                <div className="p-5 flex flex-col justify-between">
                  <div className="text-xs text-neutral-500 dark:text-neutral-400">
                    Add or Upload Orders
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowDataIntake((prev) => !prev)}
                    className="mt-2 w-full py-2 px-3 text-xs font-medium rounded-lg bg-black text-white hover:bg-neutral-800 dark:bg-white dark:text-black dark:hover:bg-neutral-200 transition-colors cursor-pointer"
                  >
                    {showDataIntake ? 'Close Order Form' : 'Add Order or Upload CSV'}
                  </button>
                  <div className="mt-1.5 text-[11px] text-neutral-500 dark:text-neutral-400">
                    Single order, Excel paste, or CSV
                  </div>
                </div>
              </div>

              {showDataIntake && (
                <SalesOrderIntakePanel
                  postalLabel={currencyCfg.postalLabel}
                  currencySymbol={currencyCfg.symbol.trim()}
                  currencyCode={currencyCfg.code}
                  nextOrderIdSuggestion={nextOrderIdSuggestion}
                  onAddSingleOrder={handleAddSingleOrder}
                  onAddBatchOrders={handleAddBatchOrders}
                  onTriggerFileUpload={openCsvFilePicker}
                  onBeforeFilePick={requireSignedInToUpload}
                  onProcessDroppedFile={processCsvFile}
                  onDownloadSampleCsv={() => downloadSampleOrdersCsv(SAMPLE_ORDERS_CSV)}
                  onLoad10kBenchmark={handleGenerate10kBenchmark}
                  onLoadMessyDemoCsv={handleLoadMessyDemoCsv}
                />
              )}

              {importHistory.length > 0 && (
                <div className="border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] rounded-xl overflow-hidden">
                  <div className="px-5 py-3 border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900/50 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-semibold text-black dark:text-white">
                      <History className="w-3.5 h-3.5 text-neutral-500" />
                      <span>Recent Imports ({importHistory.length})</span>
                    </div>
                    <span className="text-[11px] font-mono text-neutral-500">
                      Workspace history
                    </span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-neutral-200 dark:border-neutral-800 text-neutral-500 dark:text-neutral-400">
                          <th className="py-2 px-4 font-medium">Import ID</th>
                          <th className="py-2 px-4 font-medium">File</th>
                          <th className="py-2 px-4 font-medium text-right">Quality</th>
                          <th className="py-2 px-4 font-medium text-right">Imported</th>
                          <th className="py-2 px-4 font-medium text-right">Cleaned</th>
                          <th className="py-2 px-4 font-medium text-right">Duplicates</th>
                          <th className="py-2 px-4 font-medium text-right">Skipped</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800 font-mono text-[11px]">
                        {importHistory.slice(0, 5).map((entry) => (
                          <tr key={entry.importId}>
                            <td className="py-2 px-4 text-neutral-900 dark:text-neutral-100">
                              {entry.importId}
                            </td>
                            <td className="py-2 px-4 font-sans text-neutral-700 dark:text-neutral-300">
                              {entry.fileName}
                            </td>
                            <td className="py-2 px-4 text-right font-semibold text-[#16A34A] dark:text-emerald-400">
                              {entry.qualityScore !== undefined ? `${entry.qualityScore}%` : '—'}
                            </td>
                            <td className="py-2 px-4 text-right text-blue-600 dark:text-blue-400">
                              {entry.rowsAccepted.toLocaleString()} / {entry.rowsRead.toLocaleString()}
                            </td>
                            <td className="py-2 px-4 text-right text-neutral-700 dark:text-neutral-300">
                              {entry.repairedValueCount}
                            </td>
                            <td className="py-2 px-4 text-right text-amber-600 dark:text-amber-400">
                              {entry.duplicatesRemoved}
                              {entry.conflictingDuplicates > 0
                                ? ` (${entry.conflictingDuplicates} conflict)`
                                : ''}
                            </td>
                            <td className="py-2 px-4 text-right text-[#EF4444] dark:text-red-400">
                              {entry.rowsQuarantined}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Row 2: Clean Filter Bar + 8-Column Order Table */}
              <div className="border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] rounded-xl overflow-hidden">
                <div className="px-5 py-4 border-b border-neutral-200 dark:border-neutral-800 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex items-center border border-neutral-200 dark:border-neutral-800 bg-neutral-100 dark:bg-neutral-900 p-0.5 rounded-lg">
                      {(['ALL', 'PREPAID', 'COD'] as const).map((pm) => (
                        <button
                          key={pm}
                          onClick={() => setPaymentFilter(pm)}
                          className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                            paymentFilter === pm
                              ? 'bg-black text-white dark:bg-white dark:text-black'
                              : 'text-neutral-500 dark:text-neutral-400 hover:text-black dark:hover:text-white'
                          }`}
                        >
                          {pm === 'ALL' ? `All (${analysis.orders.length})` : pm}
                        </button>
                      ))}
                    </div>

                    <div className="flex items-center border border-neutral-200 dark:border-neutral-800 bg-neutral-100 dark:bg-neutral-900 p-0.5 rounded-lg overflow-x-auto">
                      {(['ALL', 'Delivered', 'Returned', 'RTO', 'Cancelled'] as const).map((st) => (
                        <button
                          key={st}
                          onClick={() => setOrderStatusFilter(st)}
                          className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                            orderStatusFilter === st
                              ? 'bg-black text-white dark:bg-white dark:text-black'
                              : 'text-neutral-500 dark:text-neutral-400 hover:text-black dark:hover:text-white'
                          }`}
                        >
                          {st === 'ALL' ? 'All Status' : st}
                        </button>
                      ))}
                    </div>

                    <div className="flex items-center border border-neutral-200 dark:border-neutral-800 bg-neutral-100 dark:bg-neutral-900 p-0.5 rounded-lg">
                      {(
                        [
                          { id: 'all', label: 'All Dates' },
                          { id: '30d', label: '30d' },
                          { id: '7d', label: '7d' },
                        ] as const
                      ).map((win) => (
                        <button
                          key={win.id}
                          onClick={() => setOrderDateWindow(win.id)}
                          className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                            orderDateWindow === win.id
                              ? 'bg-black text-white dark:bg-white dark:text-black'
                              : 'text-neutral-500 dark:text-neutral-400 hover:text-black dark:hover:text-white'
                          }`}
                        >
                          {win.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <div className="relative min-w-[200px]">
                      <Search className="w-3.5 h-3.5 text-neutral-500 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={orderSearch}
                        onChange={(e) => setOrderSearch(e.target.value)}
                        placeholder="Search order ID, customer, pincode..."
                        className="w-full pl-8 pr-3 py-1.5 text-xs border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 text-black dark:text-white rounded-lg focus:outline-none focus:border-black dark:focus:border-white"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        downloadScoredOrdersCsv(
                          analysis.orders,
                          currencyCode,
                          convertSampleRates
                        )
                      }
                      className="px-3 py-1.5 text-xs font-medium border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] hover:bg-neutral-50 dark:hover:bg-neutral-900 text-black dark:text-white rounded-lg cursor-pointer whitespace-nowrap transition-colors"
                    >
                      Download CSV
                    </button>
                  </div>
                </div>

                <div className="overflow-x-auto max-h-[540px]">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="sticky top-0 bg-neutral-50 dark:bg-neutral-900/90 border-b border-neutral-200 dark:border-neutral-800 text-neutral-500 dark:text-neutral-400 backdrop-blur-xs">
                      <tr>
                        <SortableHeaderCell
                          label="Order ID & Date"
                          align="left"
                          active={orderSort.key === 'orderDate'}
                          direction={orderSort.key === 'orderDate' ? orderSort.dir : 'desc'}
                          onClick={() =>
                            setOrderSort((prev) => ({
                              key: 'orderDate',
                              dir: prev.key === 'orderDate' && prev.dir === 'desc' ? 'asc' : 'desc',
                            }))
                          }
                        />
                        <th className="py-3 px-4 font-medium">Customer</th>
                        <th className="py-3 px-4 font-medium">{currencyCfg.postalLabel}</th>
                        <th className="py-3 px-4 font-medium">Payment Mode</th>
                        <SortableHeaderCell
                          label="Order Value"
                          align="right"
                          active={orderSort.key === 'orderValue'}
                          direction={orderSort.key === 'orderValue' ? orderSort.dir : 'desc'}
                          onClick={() =>
                            setOrderSort((prev) => ({
                              key: 'orderValue',
                              dir: prev.key === 'orderValue' && prev.dir === 'desc' ? 'asc' : 'desc',
                            }))
                          }
                        />
                        <th className="py-3 px-4 font-medium">Order Status</th>
                        <SortableHeaderCell
                          label="Risk Score"
                          align="right"
                          active={orderSort.key === 'riskScore'}
                          direction={orderSort.key === 'riskScore' ? orderSort.dir : 'desc'}
                          onClick={() =>
                            setOrderSort((prev) => ({
                              key: 'riskScore',
                              dir: prev.key === 'riskScore' && prev.dir === 'desc' ? 'asc' : 'desc',
                            }))
                          }
                        />
                        <th className="py-3 px-5 font-medium text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                      {filteredOrders.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="py-10 text-center text-neutral-500 dark:text-neutral-400">
                            No orders match your filter.
                          </td>
                        </tr>
                      ) : (
                        filteredOrders.slice(0, visibleOrderLimit).map((ord) => {
                          const isRto = isRtoStatus(ord.orderStatus);
                          const isCanc = !isRto && !ord.returnFlag && isCancelledStatus(ord.orderStatus);
                          const isRet = !isRto && (ord.returnFlag || (!isCanc && ord.refundFlag));
                          const isLoss = isRto || isRet || isCanc;
                          const isCod = isCodPayment(ord.paymentMode);
                          return (
                            <tr
                              key={ord.orderId}
                              className="hover:bg-neutral-50 dark:hover:bg-neutral-900/40 transition-colors"
                            >
                              <td className="py-3 px-4 font-mono">
                                <div className="font-medium text-black dark:text-white">
                                  {ord.orderId}
                                </div>
                                <div className="text-[11px] text-neutral-500 dark:text-neutral-400">
                                  {ord.orderDate}
                                </div>
                              </td>
                              <td className="py-3 px-4 font-mono text-black dark:text-neutral-200">
                                {ord.customerId}
                              </td>
                              <td className="py-3 px-4 font-mono text-neutral-500 dark:text-neutral-400">
                                {ord.pincode}
                              </td>
                              <td className="py-3 px-4 font-mono">
                                <span
                                  className={
                                    isCod
                                      ? 'text-amber-600 dark:text-amber-400 font-medium'
                                      : 'text-blue-600 dark:text-blue-400 font-medium'
                                  }
                                >
                                  {ord.paymentMode}
                                </span>
                              </td>
                              <td className="py-3 px-4 font-mono tabular-nums text-right font-semibold">
                                <span
                                  className={
                                    isLoss
                                      ? 'text-[#EF4444] dark:text-red-400'
                                      : 'text-[#16A34A] dark:text-emerald-400'
                                  }
                                >
                                  {formatCurrency(ord.orderValue)}
                                </span>
                              </td>
                              <td className="py-3 px-4">
                                <div
                                  className={`font-medium ${
                                    isRto
                                      ? 'text-amber-600 dark:text-amber-400'
                                      : isRet
                                      ? 'text-[#EF4444] dark:text-red-400'
                                      : isCanc
                                      ? 'text-neutral-500'
                                      : 'text-[#16A34A] dark:text-emerald-400'
                                  }`}
                                >
                                  {ord.orderStatus}
                                  {ord.refundFlag ? ' · Refunded' : ''}
                                </div>
                                {ord.returnReason && (
                                  <div className="text-[11px] text-neutral-500 dark:text-neutral-400">
                                    {ord.returnReason}
                                  </div>
                                )}
                              </td>
                              <td className="py-3 px-4 font-mono tabular-nums text-right font-semibold">
                                <span
                                  className={
                                    ord.riskLevel === 'High'
                                      ? 'text-[#EF4444] dark:text-red-400'
                                      : ord.riskLevel === 'Medium'
                                      ? 'text-amber-600 dark:text-amber-400'
                                      : 'text-[#16A34A] dark:text-emerald-400'
                                  }
                                >
                                  {ord.riskScore ?? 0} ({ord.riskLevel})
                                </span>
                              </td>
                              <td className="py-3 px-5 text-right">
                                <div className="inline-flex items-center justify-end gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const match = analysis.customers.find(
                                        (c) => c.customerId === ord.customerId
                                      );
                                      if (match) setSelectedCustomerForReview(match);
                                    }}
                                    className="px-2.5 py-1 text-xs font-medium border border-neutral-200 dark:border-neutral-800 hover:border-black dark:hover:border-white text-black dark:text-neutral-200 rounded-md cursor-pointer whitespace-nowrap"
                                  >
                                    View
                                  </button>
                                  {rolePermissions.canMutateOrders && (
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteOrder(ord.orderId)}
                                      aria-label={`Remove order ${ord.orderId}`}
                                      className="p-1 text-neutral-500 hover:text-[#EF4444] cursor-pointer"
                                      title="Delete order"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
                {filteredOrders.length > visibleOrderLimit && (
                  <div className="px-5 py-3 border-t border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900/50 flex items-center justify-between text-xs">
                    <span className="font-mono text-neutral-500 dark:text-neutral-400">
                      Showing {visibleOrderLimit.toLocaleString()} of{' '}
                      {filteredOrders.length.toLocaleString()} orders
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setVisibleOrderLimit((prev) => prev + 500)}
                        className="px-3 py-1 font-mono font-medium border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] text-black dark:text-white rounded-md cursor-pointer"
                      >
                        Load 500 More
                      </button>
                      <button
                        type="button"
                        onClick={() => setVisibleOrderLimit(filteredOrders.length)}
                        className="px-3 py-1 font-mono text-neutral-500 dark:text-neutral-400 hover:text-black dark:hover:text-white cursor-pointer"
                      >
                        Show All ({filteredOrders.length.toLocaleString()})
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 5: SETTINGS & ALERTS */}
          {activeTab === 'rules' && (
            <div className="space-y-6">
              <section className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-neutral-200 dark:divide-neutral-800 border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] rounded-xl overflow-hidden">
                <div className="p-5 flex flex-col justify-between">
                  <form onSubmit={handleSaveStoreSettings} className="space-y-4">
                    <div className="pb-3 border-b border-neutral-200 dark:border-neutral-800">
                      <h3 className="text-sm font-semibold text-black dark:text-white">
                        Store Rules &amp; Alert Limits
                      </h3>
                      <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                        Set when to flag high risk customers and high RTO {currencyCfg.postalLabel.toLowerCase()}s.
                      </p>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs text-neutral-500 dark:text-neutral-400 mb-1">
                          Store Name
                        </label>
                        <input
                          type="text"
                          maxLength={100}
                          value={profile.storeName}
                          onChange={(e) =>
                            setProfile({ ...profile, storeName: e.target.value })
                          }
                          className="w-full border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 rounded-lg px-2.5 py-1.5 text-xs text-black dark:text-white"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-neutral-500 dark:text-neutral-400 mb-1">
                          Manager Name
                        </label>
                        <input
                          type="text"
                          maxLength={100}
                          value={profile.displayName}
                          onChange={(e) =>
                            setProfile({ ...profile, displayName: e.target.value })
                          }
                          className="w-full border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 rounded-lg px-2.5 py-1.5 text-xs text-black dark:text-white"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs text-neutral-500 dark:text-neutral-400 mb-1">
                          High Risk Customer Score:{' '}
                          <span className="font-mono font-semibold text-[#EF4444] dark:text-red-400">
                            {profile.highRiskThreshold}/100
                          </span>
                        </label>
                        <input
                          type="range"
                          min={25}
                          max={90}
                          step={5}
                          value={profile.highRiskThreshold}
                          onChange={(e) =>
                            setProfile({
                              ...profile,
                              highRiskThreshold: Number(e.target.value),
                            })
                          }
                          className="w-full accent-black dark:accent-white cursor-pointer"
                        />
                      </div>

                      <div>
                        <label className="block text-xs text-neutral-500 dark:text-neutral-400 mb-1">
                          High RTO {currencyCfg.postalLabel} Limit:{' '}
                          <span className="font-mono font-semibold text-amber-600 dark:text-amber-400">
                            {profile.rtoAlertThreshold}%
                          </span>
                        </label>
                        <input
                          type="range"
                          min={5}
                          max={80}
                          step={5}
                          value={profile.rtoAlertThreshold}
                          onChange={(e) =>
                            setProfile({
                              ...profile,
                              rtoAlertThreshold: Number(e.target.value),
                            })
                          }
                          className="w-full accent-black dark:accent-white cursor-pointer"
                        />
                      </div>
                    </div>

                    <div className="flex items-center justify-between pt-2">
                      <label className="flex items-center gap-2 text-xs text-black dark:text-neutral-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={profile.pushEnabled}
                          onChange={(e) =>
                            setProfile({ ...profile, pushEnabled: e.target.checked })
                          }
                          className="accent-black dark:accent-white"
                        />
                        <span>Show alerts after CSV upload</span>
                      </label>

                      <button
                        type="submit"
                        disabled={!rolePermissions.canEditRules}
                        className="px-4 py-1.5 text-xs font-medium text-white bg-black hover:bg-neutral-800 dark:bg-white dark:text-black dark:hover:bg-neutral-200 rounded-lg cursor-pointer whitespace-nowrap transition-colors disabled:opacity-40"
                      >
                        Save Settings
                      </button>
                    </div>
                  </form>
                </div>

                <div className="p-5 flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between pb-3 border-b border-neutral-200 dark:border-neutral-800">
                      <div>
                        <h3 className="text-sm font-semibold text-black dark:text-white">
                          Store Alerts ({notifications.length})
                        </h3>
                        <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                          Alerts from your current order list
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={requestBrowserPushPermission}
                        className="px-2.5 py-1 text-xs font-medium border border-neutral-200 dark:border-neutral-800 hover:bg-neutral-50 dark:hover:bg-neutral-900 rounded-lg cursor-pointer whitespace-nowrap"
                      >
                        Test Alert
                      </button>
                    </div>

                    <div className="divide-y divide-neutral-200 dark:divide-neutral-800 max-h-64 overflow-y-auto mt-2">
                      {notifications.length === 0 ? (
                        <div className="py-10 text-center text-xs text-neutral-500 dark:text-neutral-400">
                          No alerts recorded.
                        </div>
                      ) : (
                        notifications.map((n) => (
                          <div
                            key={n.id}
                            className={`py-3 flex items-start justify-between gap-3 ${
                              n.read ? 'opacity-60' : ''
                            }`}
                          >
                            <div className="space-y-0.5">
                              <div className="text-xs font-semibold text-black dark:text-white">
                                {n.title}
                              </div>
                              <p className="text-xs text-neutral-500 dark:text-neutral-400">
                                {n.message}
                              </p>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() => handleSendAlertToMail(n)}
                                title="Send this alert to configured email recipients"
                                className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium border border-neutral-200 dark:border-neutral-800 hover:border-black dark:hover:border-white text-black dark:text-neutral-200 rounded cursor-pointer whitespace-nowrap"
                              >
                                <Mail className="w-3 h-3" />
                                <span>Send to Mail</span>
                              </button>
                              {!n.read && (
                                <button
                                  onClick={() => handleMarkNotificationRead(n)}
                                  className="text-[11px] underline text-black dark:text-neutral-300 cursor-pointer whitespace-nowrap"
                                >
                                  Read
                                </button>
                              )}
                              <button
                                onClick={() => handleDeleteNotification(n)}
                                aria-label="Delete alert"
                                className="p-1 text-neutral-500 hover:text-[#EF4444] cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              </section>

              <TeamAndMailSettings
                storeName={profile.storeName}
                ownerEmail={user?.email || profile.email}
                members={teamMembers}
                currentRole={operatorSession.role}
                currentOperatorName={operatorSession.operatorName}
                permissions={rolePermissions}
                mailConfig={alertMailConfig}
                onAddMember={handleAddTeamMember}
                onUpdateMember={handleUpdateTeamMember}
                onRemoveMember={handleRemoveTeamMember}
                onTenantJoined={async (joinedTenantId) => {
                  await bootstrapServerSession(user, joinedTenantId);
                }}
                onRefreshTeam={async () => {
                  await bootstrapServerSession(
                    user,
                    activeTenantIdRef.current || undefined,
                    activeWorkspaceIdRef.current || undefined
                  );
                }}
                onSaveMailConfig={handleSaveMailConfig}
                onSendTestEmail={handleSendTestEmail}
                getAuthHeaders={getApiAuthHeaders}
                mailStatusRefreshKey={mailStatusRefreshKey}
              />

              <BackupRestorePanel
                ownerId={workspaceOwnerId}
                accountEmail={user?.email || undefined}
                storeName={profile.storeName}
                canManageBackups={rolePermissions.canEditRules && canUploadOwnData(user)}
                backupsAllowed={true}
                refreshTrigger={backupsRefreshKey}
                getAuthHeaders={getApiAuthHeaders}
                buildCurrentSnapshot={buildCurrentBackupPayload}
                onRestored={handleRestoreBackupPayload}
                onStatusMessage={(msg) => setStatusBanner(msg)}
              />

              <AutomationPlaybooksPanel
                storeName={profile.storeName}
                postalLabel={currencyCfg.postalLabel}
                rtoAlertThreshold={profile.rtoAlertThreshold}
                highRiskThreshold={profile.highRiskThreshold}
                canEditRules={rolePermissions.canEditRules}
                canPurgeData={rolePermissions.canPurgeData}
                playbooksAllowed={true}
                config={playbookConfig}
                impact={playbookImpact}
                auditEntries={auditEntries}
                formatCurrency={formatCurrency}
                onUpdateConfig={handleSavePlaybookConfig}
                onClearAuditTrail={() => {
                  clearAuditTrail(workspaceOwnerId, profile.storeName);
                  setAuditEntries([]);
                }}
              />

              <section className="border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-sm font-semibold text-black dark:text-white">
                    {!IS_PUBLIC_DEMO && hasFirebaseConfig() && user && db ? (
                      <Cloud className="w-4 h-4 text-[#16A34A] dark:text-emerald-400" />
                    ) : user ? (
                      <UserCircle className="w-4 h-4 text-[#16A34A] dark:text-emerald-400" />
                    ) : (
                      <CloudOff className="w-4 h-4 text-neutral-500" />
                    )}
                    <span>
                      Cloud Sync:{' '}
                      {user ? user.email || user.uid : 'Local Session (Sign-in optional)'}
                    </span>
                  </div>
                  <p className="text-xs text-neutral-500 dark:text-neutral-400">
                    {!IS_PUBLIC_DEMO && hasFirebaseConfig() && user && db
                      ? syncingBatch
                        ? 'Syncing batch orders cleanly with Firestore...'
                        : 'All orders, customer dispositions, alerts, playbooks, and team settings store privately under your Google UID in Firestore.'
                      : 'Running in instant browser session mode so anyone can test CSV scoring, rules, and exports right away.'}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleExportWorkspaceArchive}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] hover:bg-neutral-50 dark:hover:bg-neutral-900 text-black dark:text-white rounded-lg cursor-pointer whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Export Full JSON</span>
                  </button>
                  {rolePermissions.canPurgeData && (
                    <>
                      <button
                        type="button"
                        onClick={handleResetWorkspaceStorage}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] hover:bg-neutral-50 dark:hover:bg-neutral-900 text-black dark:text-white rounded-lg cursor-pointer whitespace-nowrap"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Clear Local Cache</span>
                      </button>
                      <button
                        type="button"
                        onClick={handlePurgeAllWorkspaceData}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-red-200 dark:border-red-900/60 bg-red-50/60 dark:bg-red-950/20 text-[#EF4444] dark:text-red-400 rounded-lg cursor-pointer whitespace-nowrap"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Purge All Data</span>
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => setIsAccountModalOpen(true)}
                    className="px-3 py-1.5 text-xs font-medium border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] text-black dark:text-white rounded-lg cursor-pointer whitespace-nowrap"
                  >
                    Switch Google Account
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void handleSignOut();
                    }}
                    className="px-3 py-1.5 text-xs font-medium border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] text-black dark:text-white rounded-lg cursor-pointer whitespace-nowrap"
                  >
                    Sign out
                  </button>
                </div>
              </section>

              <section className="border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] rounded-xl p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 text-sm font-semibold text-black dark:text-white">
                      <ShieldCheck className="w-4 h-4 text-[#16A34A] dark:text-emerald-400" />
                      <span>Data Retention Policy &amp; DPDP Archive Export</span>
                    </div>
                    <p className="text-xs text-neutral-500 dark:text-neutral-400">
                      Configure automated purge windows for workspace records and export portable account archives.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={dpdpExporting}
                    onClick={() => {
                      void handleDownloadDpdpExport();
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-black dark:text-white cursor-pointer disabled:opacity-50 shrink-0"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>{dpdpExporting ? 'Preparing ZIP…' : 'Download DPDP Export (ZIP)'}</span>
                  </button>
                </div>

                <form onSubmit={handleSaveTenantRetention} className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <label className="block space-y-1">
                      <span className="text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                        Order Risk Data (days)
                      </span>
                      <input
                        type="number"
                        min={7}
                        max={3650}
                        disabled={!rolePermissions.canManageTeam}
                        value={tenantRetention.ordersDays}
                        onChange={(e) =>
                          setTenantRetention((prev) => ({
                            ...prev,
                            ordersDays: Math.max(7, Number(e.target.value) || 7),
                          }))
                        }
                        className="w-full px-3 py-1.5 text-xs font-mono rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 text-black dark:text-white disabled:opacity-60"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                        Audit Logs (days)
                      </span>
                      <input
                        type="number"
                        min={7}
                        max={3650}
                        disabled={!rolePermissions.canManageTeam}
                        value={tenantRetention.auditDays}
                        onChange={(e) =>
                          setTenantRetention((prev) => ({
                            ...prev,
                            auditDays: Math.max(7, Number(e.target.value) || 7),
                          }))
                        }
                        className="w-full px-3 py-1.5 text-xs font-mono rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 text-black dark:text-white disabled:opacity-60"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                        Webhook Payloads (days)
                      </span>
                      <input
                        type="number"
                        min={7}
                        max={3650}
                        disabled={!rolePermissions.canManageTeam}
                        value={tenantRetention.webhooksDays}
                        onChange={(e) =>
                          setTenantRetention((prev) => ({
                            ...prev,
                            webhooksDays: Math.max(7, Number(e.target.value) || 7),
                          }))
                        }
                        className="w-full px-3 py-1.5 text-xs font-mono rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 text-black dark:text-white disabled:opacity-60"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                        Encrypted Backups (days)
                      </span>
                      <input
                        type="number"
                        min={7}
                        max={3650}
                        disabled={!rolePermissions.canManageTeam}
                        value={tenantRetention.backupsDays}
                        onChange={(e) =>
                          setTenantRetention((prev) => ({
                            ...prev,
                            backupsDays: Math.max(7, Number(e.target.value) || 7),
                          }))
                        }
                        className="w-full px-3 py-1.5 text-xs font-mono rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 text-black dark:text-white disabled:opacity-60"
                      />
                    </label>
                  </div>

                  {retentionFeedback && (
                    <div
                      className={`text-xs rounded-lg px-3 py-2 border ${
                        retentionFeedback.type === 'ok'
                          ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                          : 'border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300'
                      }`}
                    >
                      {retentionFeedback.text}
                    </div>
                  )}

                  {rolePermissions.canManageTeam && (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <button
                        type="submit"
                        disabled={retentionSaving}
                        className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-[#009655] hover:bg-[#008048] text-white cursor-pointer disabled:opacity-50"
                      >
                        {retentionSaving ? 'Saving Retention…' : 'Save Retention Windows'}
                      </button>
                      <a
                        href="/privacy"
                        onClick={(e) => {
                          e.preventDefault();
                          navigateLegalRoute('/privacy');
                        }}
                        className="text-xs text-neutral-500 dark:text-neutral-400 hover:text-black dark:hover:text-white underline underline-offset-4"
                      >
                        Read full Privacy Policy &amp; DPA
                      </a>
                    </div>
                  )}
                </form>
              </section>
            </div>
          )}

          {/* Minimal Quiet Footer */}
          <footer className="pt-4 border-t border-neutral-200 dark:border-neutral-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-neutral-500 dark:text-neutral-400">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span className="inline-flex items-center gap-1.5">
                <RtoiqLogo variant="full" className="h-3.5 w-auto" />
                <span>Store Analytics</span>
              </span>
              {LEGAL_ROUTES.map((routeMeta) => (
                <a
                  key={routeMeta.path}
                  href={routeMeta.path}
                  onClick={(e) => {
                    e.preventDefault();
                    navigateLegalRoute(routeMeta.path);
                  }}
                  className="hover:text-black dark:hover:text-white underline underline-offset-4 cursor-pointer"
                >
                  {routeMeta.shortLabel}
                </a>
              ))}
              <button
                type="button"
                onClick={() => setLegalModalTab('compliance')}
                className="hover:text-black dark:hover:text-white underline underline-offset-4 cursor-pointer"
              >
                PII ({piiMaskingEnabled ? 'Masked' : 'Standard'})
              </button>
              <button
                type="button"
                onClick={() => setIsTutorialOpen(true)}
                className="hover:text-black dark:hover:text-white underline underline-offset-4 cursor-pointer"
              >
                Quick Guide
              </button>
            </div>
            <div className="flex items-center gap-4">
              <button
                onClick={() =>
                  downloadScoredOrdersCsv(
                    analysis.orders,
                    currencyCode,
                    convertSampleRates
                  )
                }
                className="hover:text-black dark:hover:text-white underline underline-offset-4 cursor-pointer"
              >
                Orders CSV
              </button>
              <button
                onClick={() =>
                  downloadCustomerRiskCsv(
                    analysis.customers,
                    currencyCode,
                    convertSampleRates
                  )
                }
                className="hover:text-black dark:hover:text-white underline underline-offset-4 cursor-pointer"
              >
                Customers CSV
              </button>
              <button
                onClick={() => {
                  downloadRiskSummaryPdf(
                    analysis.summary,
                    analysis.customers,
                    profile.storeName,
                    currencyCode,
                    convertSampleRates
                  ).catch((err) => {
                    console.error('PDF export failed:', err);
                    alert('Could not create the PDF. Please check your connection and try again.');
                  });
                }}
                className="hover:text-black dark:hover:text-white underline underline-offset-4 cursor-pointer"
              >
                Summary PDF
              </button>
            </div>
          </footer>
        </main>
      </div>

      {/* Mobile Bottom Bar */}
      <nav className="lg:hidden fixed bottom-0 inset-x-0 z-40 min-h-[52px] bg-white dark:bg-[#111113] border-t border-neutral-200 dark:border-neutral-800 grid grid-cols-5">
        {(
          [
            { id: 'overview', label: 'Overview' },
            { id: 'customers', label: `Customers (${analysis.summary.highRiskCustomers})` },
            { id: 'pincode', label: `${currencyCfg.postalLabel}s` },
            { id: 'data', label: 'Orders' },
            { id: 'rules', label: 'Settings' },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            onClick={() => setActiveTab(item.id)}
            className={`min-h-[48px] flex items-center justify-center text-xs font-medium cursor-pointer whitespace-nowrap transition-colors ${
              activeTab === item.id
                ? 'text-black dark:text-white font-semibold border-t-2 border-black dark:border-white'
                : 'text-neutral-500 dark:text-neutral-400'
            }`}
          >
            {item.label}
          </button>
        ))}
      </nav>

      {isIntakeModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[1px] flex items-center justify-center p-3 sm:p-6 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label="Add orders and import CSV"
        >
          <div className="w-full max-w-4xl my-auto">
            <SalesOrderIntakePanel
              isModal
              postalLabel={currencyCfg.postalLabel}
              currencySymbol={currencyCfg.symbol.trim()}
              currencyCode={currencyCfg.code}
              nextOrderIdSuggestion={nextOrderIdSuggestion}
              onAddSingleOrder={handleAddSingleOrder}
              onAddBatchOrders={handleAddBatchOrders}
              onTriggerFileUpload={() => {
                setIsIntakeModalOpen(false);
                openCsvFilePicker();
              }}
              onBeforeFilePick={requireSignedInToUpload}
              onProcessDroppedFile={(file) => {
                setIsIntakeModalOpen(false);
                processCsvFile(file);
              }}
              onDownloadSampleCsv={() => downloadSampleOrdersCsv(SAMPLE_ORDERS_CSV)}
              onLoad10kBenchmark={() => {
                setIsIntakeModalOpen(false);
                handleGenerate10kBenchmark();
              }}
              onLoadMessyDemoCsv={handleLoadMessyDemoCsv}
              onClose={() => setIsIntakeModalOpen(false)}
            />
          </div>
        </div>
      )}

      {selectedCustomerForReview && (
        <CustomerReviewModal
          customer={selectedCustomerForReview}
          customerOrders={analysis.orders.filter(
            (o) => o.customerId === selectedCustomerForReview.customerId
          )}
          existingReview={reviewsMap[selectedCustomerForReview.customerId]}
          formatCurrency={formatCurrency}
          piiMaskingEnabled={piiMaskingEnabled}
          onClose={() => setSelectedCustomerForReview(null)}
          onSaveReview={handleSaveCustomerReview}
        />
      )}

      {legalModalTab && (
        <LegalComplianceModal
          initialTab={legalModalTab}
          storeName={profile.storeName}
          currencyConfig={currencyCfg}
          piiMaskingEnabled={piiMaskingEnabled}
          onTogglePiiMasking={handleTogglePiiMasking}
          onNavigateLegal={navigateLegalRoute}
          onClose={() => setLegalModalTab(null)}
        />
      )}

      {pendingImport && (
        <ImportValidationModal
          fileName={pendingImport.fileName}
          pipelineResult={pendingImport.result}
          slashDateFormat={pendingImport.slashDateFormat}
          statusOverrides={pendingImport.statusOverrides}
          paymentModeOverrides={pendingImport.paymentModeOverrides}
          columnOverrides={pendingImport.columnOverrides}
          allowZeroValueOrders={pendingImport.allowZeroValueOrders}
          currencyCode={currencyCode}
          convertSampleRates={convertSampleRates}
          onChangeSlashDateFormat={(fmt) =>
            handleUpdatePendingImportOptions(
              fmt,
              pendingImport.statusOverrides,
              pendingImport.paymentModeOverrides,
              pendingImport.columnOverrides,
              pendingImport.allowZeroValueOrders
            )
          }
          onChangeStatusOverride={(rawLower, mapped) => {
            const nextStatus = {
              ...pendingImport.statusOverrides,
              [rawLower]: mapped,
            };
            handleUpdatePendingImportOptions(
              pendingImport.slashDateFormat,
              nextStatus,
              pendingImport.paymentModeOverrides,
              pendingImport.columnOverrides,
              pendingImport.allowZeroValueOrders
            );
          }}
          onChangePaymentOverride={(rawLower, mapped) => {
            const nextPayment = {
              ...pendingImport.paymentModeOverrides,
              [rawLower]: mapped,
            };
            handleUpdatePendingImportOptions(
              pendingImport.slashDateFormat,
              pendingImport.statusOverrides,
              nextPayment,
              pendingImport.columnOverrides,
              pendingImport.allowZeroValueOrders
            );
          }}
          onChangeColumnOverride={(sourceHeader, canonicalField) => {
            const nextCols = { ...pendingImport.columnOverrides };
            if (canonicalField) {
              nextCols[sourceHeader] = canonicalField;
            } else {
              delete nextCols[sourceHeader];
            }
            handleUpdatePendingImportOptions(
              pendingImport.slashDateFormat,
              pendingImport.statusOverrides,
              pendingImport.paymentModeOverrides,
              nextCols,
              pendingImport.allowZeroValueOrders
            );
          }}
          onToggleAllowZeroValue={(allow) =>
            handleUpdatePendingImportOptions(
              pendingImport.slashDateFormat,
              pendingImport.statusOverrides,
              pendingImport.paymentModeOverrides,
              pendingImport.columnOverrides,
              allow
            )
          }
          onConfirmImport={handleConfirmPendingImport}
          onCancelImport={() => {
            setPendingImport(null);
            setStatusBanner('CSV import cancelled. Previous data was kept.');
          }}
        />
      )}

      {isTutorialOpen && !isAccountModalOpen && (
        <OnboardingTutorialModal
          postalLabel={currencyCfg.postalLabel}
          onClose={handleDismissTutorial}
          onUploadCsv={() => {
            handleDismissTutorial();
            openCsvFilePicker();
          }}
          onOpenManualIntake={() => {
            handleDismissTutorial();
            setIsIntakeModalOpen(true);
          }}
          onLoadDemoRing={() => {
            handleDismissTutorial();
            handleLoadSampleDataset(true);
          }}
        />
      )}

      {isConnectorsModalOpen && (
        <LiveConnectorsModal
          sseConnected={sseConnected}
          events={integrationEvents}
          postalLabel={currencyCfg.postalLabel}
          highRiskThreshold={profile.highRiskThreshold}
          rtoAlertThreshold={profile.rtoAlertThreshold}
          highCodVerifyAmount={playbookConfig.highCodVerifyAmount}
          checkoutApiAllowed={true}
          canManageCredentials={rolePermissions.canManageTeam}
          getAuthHeaders={getApiAuthHeaders}
          onOrdersSynced={(orders, label) => {
            handleAddBatchOrders(orders, label);
          }}
          onRefreshFeed={fetchIntegrationFeed}
          onClearFeed={handleClearIntegrationFeed}
          onClose={() => setIsConnectorsModalOpen(false)}
        />
      )}

      {importProgress && (
        <ImportProgressModal
          state={importProgress}
          onCancel={() => {
            importCancelRef.current = true;
          }}
          onRetry={retryFailedImportRows}
          onDownloadFailures={downloadFailedImportRows}
          onClose={() => setImportProgress(null)}
        />
      )}

      {isAccountModalOpen && (
        <AccountAuthModal
          required={false}
          currentUser={user}
          storeName={profile.storeName}
          mfaRequiredByOrg={mfaRequiredByOrg}
          mfaEnrolled={mfaEnrolled}
          getAuthHeaders={getApiAuthHeaders}
          onSignOut={handleSignOut}
          onNavigateLegal={navigateLegalRoute}
          onClose={() => setIsAccountModalOpen(false)}
        />
      )}
    </div>
  );
}
