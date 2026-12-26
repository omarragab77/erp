export type Language = 'en' | 'ar' | 'fr';

export type ModuleKey =
  | 'dashboard'
  | 'accounting'
  | 'inventory'
  | 'sales'
  | 'purchasing'
  | 'hr'
  | 'pos'
  | 'manufacturing'
  | 'installments'
  | 'reports'
  | 'admin'
  | 'settings';

export type IndustryKey =
  | 'manufacturing'
  | 'pharmaceutical'
  | 'mobile_electronics'
  | 'installment_finance'
  | 'retail'
  | 'supermarket'
  | 'electrical_appliances'
  | 'wholesale'
  | 'multi_branch_enterprise';

export type TrackingMode = 'none' | 'batch_expiry' | 'serial_imei' | 'variant';
export type AccountingMethod = 'accrual' | 'cash';

export interface IndustryPreset {
  key: IndustryKey;
  recommendedModules: ModuleKey[];
  defaultTrackingMode: TrackingMode;
  features: {
    batchExpiry: boolean;
    serialImei: boolean;
    warranty: boolean;
    pos: boolean;
    bom: boolean;
    installments: boolean;
    creditLimits: boolean;
    variants: boolean;
  };
}

export const INDUSTRY_PRESETS: Record<IndustryKey, IndustryPreset> = {
  pharmaceutical: {
    key: 'pharmaceutical',
    recommendedModules: ['dashboard', 'accounting', 'inventory', 'sales', 'purchasing', 'hr', 'reports', 'admin', 'settings'],
    defaultTrackingMode: 'batch_expiry',
    features: { batchExpiry: true, serialImei: false, warranty: false, pos: false, bom: false, installments: false, creditLimits: true, variants: false },
  },
  mobile_electronics: {
    key: 'mobile_electronics',
    recommendedModules: ['dashboard', 'accounting', 'inventory', 'sales', 'purchasing', 'pos', 'installments', 'hr', 'reports', 'admin', 'settings'],
    defaultTrackingMode: 'serial_imei',
    features: { batchExpiry: false, serialImei: true, warranty: true, pos: true, bom: false, installments: true, creditLimits: true, variants: true },
  },
  installment_finance: {
    key: 'installment_finance',
    recommendedModules: ['dashboard', 'accounting', 'sales', 'installments', 'hr', 'reports', 'admin', 'settings'],
    defaultTrackingMode: 'serial_imei',
    features: { batchExpiry: false, serialImei: true, warranty: false, pos: false, bom: false, installments: true, creditLimits: true, variants: false },
  },
  supermarket: {
    key: 'supermarket',
    recommendedModules: ['dashboard', 'accounting', 'inventory', 'sales', 'purchasing', 'pos', 'hr', 'reports', 'admin', 'settings'],
    defaultTrackingMode: 'batch_expiry',
    features: { batchExpiry: true, serialImei: false, warranty: false, pos: true, bom: false, installments: false, creditLimits: false, variants: true },
  },
  retail: {
    key: 'retail',
    recommendedModules: ['dashboard', 'accounting', 'inventory', 'sales', 'purchasing', 'pos', 'hr', 'reports', 'admin', 'settings'],
    defaultTrackingMode: 'variant',
    features: { batchExpiry: false, serialImei: false, warranty: false, pos: true, bom: false, installments: false, creditLimits: true, variants: true },
  },
  manufacturing: {
    key: 'manufacturing',
    recommendedModules: ['dashboard', 'accounting', 'inventory', 'sales', 'purchasing', 'manufacturing', 'hr', 'reports', 'admin', 'settings'],
    defaultTrackingMode: 'batch_expiry',
    features: { batchExpiry: true, serialImei: false, warranty: true, pos: false, bom: true, installments: false, creditLimits: true, variants: true },
  },
  electrical_appliances: {
    key: 'electrical_appliances',
    recommendedModules: ['dashboard', 'accounting', 'inventory', 'sales', 'purchasing', 'pos', 'installments', 'hr', 'reports', 'admin', 'settings'],
    defaultTrackingMode: 'serial_imei',
    features: { batchExpiry: false, serialImei: true, warranty: true, pos: true, bom: false, installments: true, creditLimits: true, variants: true },
  },
  wholesale: {
    key: 'wholesale',
    recommendedModules: ['dashboard', 'accounting', 'inventory', 'sales', 'purchasing', 'hr', 'reports', 'admin', 'settings'],
    defaultTrackingMode: 'batch_expiry',
    features: { batchExpiry: true, serialImei: false, warranty: false, pos: false, bom: false, installments: false, creditLimits: true, variants: false },
  },
  multi_branch_enterprise: {
    key: 'multi_branch_enterprise',
    recommendedModules: ['dashboard', 'accounting', 'inventory', 'sales', 'purchasing', 'hr', 'pos', 'manufacturing', 'installments', 'reports', 'admin', 'settings'],
    defaultTrackingMode: 'none',
    features: { batchExpiry: true, serialImei: true, warranty: true, pos: true, bom: true, installments: true, creditLimits: true, variants: true },
  },
};

export interface Company {
  id: string;
  code: string;
  name: string;
  legal_name: string;
  industry: IndustryKey;
  company_size: string;
  country: string;
  currency: string;
  tax_id: string;
  tax_rate: number;
  accounting_method: AccountingMethod;
  onboarding_completed: number;
  is_demo: number;
  workspace_type?: 'standard' | 'demo_populated' | 'demo_empty';
  settings_json: string;
  created_at: string;
}

export interface Branch {
  id: string;
  company_id: string;
  code: string;
  name: string;
  city: string;
  address: string;
  phone: string;
  is_main: number;
  status: 'active' | 'inactive';
}

export interface Warehouse {
  id: string;
  company_id: string;
  branch_id: string;
  branch_name?: string;
  code: string;
  name: string;
  location: string;
  type: 'main' | 'retail' | 'cold_chain' | 'raw_materials' | 'finished_goods' | 'transit';
  status: 'active' | 'inactive';
}

export interface CostCenter {
  id: string;
  company_id: string;
  branch_id: string | null;
  code: string;
  name: string;
  type: 'branch' | 'department' | 'project';
  status: 'active' | 'inactive';
}

export interface AuthUser {
  id: string;
  email: string;
  full_name: string;
  language: Language;
  role_code: string;
  role_name: string;
  permissions: string[];
  company_id: string;
  allowed_branch_ids: string[] | null;
  is_super_admin: boolean;
}

export interface SessionPayload {
  token: string;
  user: AuthUser;
  company: Company;
  companies: Company[];
  branches: Branch[];
  warehouses: Warehouse[];
  costCenters: CostCenter[];
  enabledModules: ModuleKey[];
  unreadNotifications: number;
}
