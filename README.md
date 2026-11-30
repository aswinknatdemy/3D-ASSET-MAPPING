# Office Space & Asset Mapper (Standalone Test Project)

Isolated test implementation inside `2dmap/` (no changes made to `Vandmark-ERP-backend` or `Vandmark-ERP-frontend`).

## Run Backend (Django 4.2 + DRF + SQLite)
```powershell
cd 2dmap\backend
.\.venv\Scripts\python.exe manage.py runserver 8005
```

## Run Frontend (React 19 + TypeScript + Vite + Tailwind)
```powershell
cd 2dmap\frontend
npm run dev
```
Open `http://localhost:5175`.

## Demo Accounts
- **Admin (Full Edit)**: `admin` / `admin123`
- **HR (Seating Only)**: `hr` / `hr123`
- **Viewer (Read-Only)**: `viewer` / `viewer123`

## Verification Commands
```powershell
# Backend tests
cd 2dmap\backend && .\.venv\Scripts\python.exe manage.py test office_map

# Frontend tests & production build
cd 2dmap\frontend && npm test && npm run build
```
