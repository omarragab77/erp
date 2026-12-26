# Meridian ERP Database

This directory holds the project's embedded relational database directly inside the repository files:

- `database/schema.sql` — Complete multi-tenant relational schema (companies, branches, warehouses, cost centers, RBAC, immutable double-entry ledger, inventory, lots/IMEI, sales, purchases, returns, payments, HR/payroll, POS, manufacturing, installments, notifications, and audit trail).
- `database/meridian_erp.db` — Active SQLite database file created and maintained automatically by `server/db.ts` (configurable via `DB_PATH` in `.env`).

## Testing Workspaces

1. **Empty Clean Test Account (`demo_empty`)**: Zero products, zero customers, zero suppliers, zero invoices, zero stock, zero employees, and zero journal entries — ready with Chart of Accounts, one branch, one warehouse, one cost center, all 12 modules active, and FY 2026 open so you can test every workflow from scratch (sales, purchases, returns, payments, manufacturing, payroll, POS, installments, and accounting statements).
2. **Populated Demo Workspace (`demo_populated`)**: Realistic multi-company sandbox pre-loaded with balanced historical entries.
3. **Standard Company Registration**: Create your own real company with the 4-step industry onboarding wizard.
