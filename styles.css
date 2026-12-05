:root {
  --forest: #0B3D2E;
  --forest-dark: #07291F;
  --forest-soft: #ECFDF5;
  --sienna: #7C2D12;
  --sienna-soft: #FFF7ED;
  --royal: #1D4ED8;
  --royal-soft: #EFF6FF;
  --bg: #F3F4F6;
  --card: #FFFFFF;
  --text: #111827;
  --muted: #6B7280;
  --border: #E5E7EB;
  --ok-bg: #DCFCE7;
  --ok-fg: #166534;
  --err-bg: #FEE2E2;
  --err-fg: #991B1B;
  --warn-bg: #FEF9C3;
  --warn-fg: #854D0E;
  --radius: 14px;
  --shadow: 0 2px 10px rgba(17, 24, 39, 0.06);
}

* { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }

body {
  margin: 0;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
  background: var(--bg);
  color: var(--text);
  font-size: 15px;
  line-height: 1.45;
  padding-bottom: 92px;
}

.hidden { display: none !important; }

/* Top App Bar */
.topbar {
  position: sticky;
  top: 0;
  z-index: 40;
  background: var(--forest);
  color: #FFFFFF;
  padding: 12px 16px;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.14);
}

.topbar.expense-mode { background: var(--sienna); }

.topbar-inner {
  max-width: 1120px;
  margin: 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.brand-group {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.brand-title {
  font-size: 17px;
  font-weight: 700;
  letter-spacing: 0.2px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.brand-sub {
  font-size: 11px;
  opacity: 0.85;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.top-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.pill-btn {
  background: rgba(255, 255, 255, 0.14);
  color: #FFFFFF;
  border: 1px solid rgba(255, 255, 255, 0.24);
  border-radius: 999px;
  padding: 6px 12px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.pill-btn:hover { background: rgba(255, 255, 255, 0.24); }

.user-chip {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  background: rgba(255, 255, 255, 0.14);
  padding: 4px 10px 4px 5px;
  border-radius: 999px;
  font-size: 12px;
  max-width: 210px;
}

.user-avatar {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: #FFFFFF;
  color: var(--forest);
  font-weight: 700;
  font-size: 11px;
  display: grid;
  place-items: center;
  overflow: hidden;
  flex-shrink: 0;
}

.user-avatar img { width: 100%; height: 100%; object-fit: cover; }

.user-name-txt {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* Main Container */
.container {
  max-width: 1120px;
  margin: 0 auto;
  padding: 14px;
}

/* Auth Screen */
.auth-wrap {
  min-height: calc(100vh - 90px);
  display: grid;
  place-items: center;
  padding: 16px;
}

.auth-card {
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 18px;
  padding: 26px 22px;
  max-width: 440px;
  width: 100%;
  box-shadow: var(--shadow);
  text-align: center;
}

.auth-badge {
  display: inline-block;
  background: var(--forest-soft);
  color: var(--forest);
  font-weight: 700;
  font-size: 12px;
  padding: 4px 12px;
  border-radius: 999px;
  margin-bottom: 10px;
}

.auth-card h1 {
  margin: 0 0 8px;
  font-size: 22px;
  color: var(--forest);
}

.auth-card p {
  margin: 0 0 18px;
  color: var(--muted);
  font-size: 14px;
}

.google-btn {
  width: 100%;
  background: var(--forest);
  color: #FFFFFF;
  border: 0;
  border-radius: 10px;
  padding: 12px 16px;
  font-size: 15px;
  font-weight: 700;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
}

.google-btn:hover { background: var(--forest-dark); }

.demo-btn {
  width: 100%;
  margin-top: 10px;
  background: #F9FAFB;
  color: var(--text);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 10px 14px;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}

/* Folder Header & Grid */
.section-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 14px;
}

.section-title {
  margin: 0;
  font-size: 19px;
  font-weight: 700;
  color: var(--forest);
}

.section-sub {
  margin: 2px 0 0;
  font-size: 12px;
  color: var(--muted);
}

.folder-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(290px, 1fr));
  gap: 14px;
}

.folder-card {
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  padding: 16px;
  box-shadow: var(--shadow);
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 12px;
  cursor: pointer;
  transition: transform 0.14s ease, border-color 0.14s ease;
}

.folder-card:hover {
  transform: translateY(-2px);
  border-color: var(--forest);
}

.folder-top {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 8px;
}

.folder-name {
  font-size: 17px;
  font-weight: 700;
  color: var(--text);
  margin: 0 0 4px;
}

.folder-meta {
  font-size: 12px;
  color: var(--muted);
}

.folder-stats {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
  background: #F9FAFB;
  border-radius: 10px;
  padding: 10px;
}

.f-stat-lbl { font-size: 11px; color: var(--muted); }
.f-stat-val { font-size: 13px; font-weight: 700; margin-top: 2px; }

.folder-foot {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  border-top: 1px solid var(--border);
  padding-top: 10px;
}

/* Cards, KPIs, Tables */
.card {
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  padding: 14px;
  box-shadow: var(--shadow);
  margin-bottom: 14px;
}

.kpi-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 10px;
  margin-bottom: 14px;
}

@media (min-width: 768px) {
  .kpi-grid { grid-template-columns: repeat(4, 1fr); }
}

.kpi {
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 12px;
  box-shadow: var(--shadow);
}

.kpi.highlight-ok { background: var(--ok-bg); border-color: #BBF7D0; }
.kpi.highlight-info { background: var(--royal-soft); border-color: #BFDBFE; }

.kpi-label { font-size: 11px; font-weight: 700; color: var(--muted); text-transform: uppercase; }
.kpi-val { font-size: 18px; font-weight: 800; margin-top: 4px; color: var(--text); }

.year-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 10px 14px;
  margin-bottom: 14px;
}

.year-input {
  background: var(--warn-bg);
  color: var(--warn-fg);
  border: 1px solid #EAB308;
  border-radius: 8px;
  padding: 6px 10px;
  font-weight: 700;
  font-size: 15px;
  width: 96px;
}

.table-wrap {
  width: 100%;
  overflow-x: auto;
  border: 1px solid var(--border);
  border-radius: 10px;
}

table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
  min-width: 640px;
}

th {
  background: var(--forest);
  color: #FFFFFF;
  font-weight: 700;
  padding: 9px 10px;
  text-align: left;
  white-space: nowrap;
}

th.expense-th { background: var(--sienna); }
th.settings-th { background: var(--royal); }

td {
  padding: 8px 10px;
  border-top: 1px solid var(--border);
  white-space: nowrap;
}

tr.total-row td {
  background: #F3F4F6;
  font-weight: 700;
}

tr.selected-row td {
  background: #FEF3C7 !important;
}

.num { text-align: right; font-variant-numeric: tabular-nums; }

.badge {
  display: inline-block;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 700;
}

.badge-active { background: var(--ok-bg); color: var(--ok-fg); }
.badge-cancelled { background: var(--err-bg); color: var(--err-fg); }

/* Buttons & Forms */
button { font-family: inherit; }

.btn {
  background: var(--forest);
  color: #FFFFFF;
  border: 0;
  border-radius: 9px;
  padding: 9px 14px;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
}

.btn:hover { opacity: 0.94; }
.btn:disabled { opacity: 0.5; cursor: not-allowed; }
.btn-expense { background: var(--sienna); }
.btn-royal { background: var(--royal); }
.btn-sec { background: #E5E7EB; color: var(--text); }
.btn-danger { background: #DC2626; color: #FFFFFF; }
.btn-sm { padding: 6px 10px; font-size: 12px; border-radius: 7px; }

.btn-dashed {
  width: 100%;
  background: #FFFFFF;
  color: #374151;
  border: 1px dashed #9CA3AF;
  border-radius: 9px;
  padding: 9px 12px;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  margin-top: 8px;
}

label {
  display: block;
  margin: 10px 0 4px;
  font-size: 12px;
  font-weight: 700;
  color: #374151;
}

input, select, textarea {
  width: 100%;
  padding: 9px 10px;
  border: 1px solid #D1D5DB;
  border-radius: 8px;
  font-size: 15px;
  font-family: inherit;
  background: #FFFFFF;
  color: var(--text);
}

.row-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.row-3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }

@media (max-width: 560px) {
  .row-2, .row-3 { grid-template-columns: 1fr; }
}

/* Sticky Quick Entry Bar & Bottom Nav */
.quick-bar {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 58px;
  z-index: 35;
  background: rgba(255, 255, 255, 0.96);
  backdrop-filter: blur(8px);
  border-top: 1px solid var(--border);
  padding: 8px 12px;
}

.quick-bar-inner {
  max-width: 1120px;
  margin: 0 auto;
  display: flex;
  gap: 10px;
}

.quick-bar-inner .btn { flex: 1; padding: 10px 12px; }

.bottom-nav {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 40;
  height: 58px;
  background: #FFFFFF;
  border-top: 1px solid var(--border);
  display: grid;
  grid-template-columns: repeat(4, 1fr);
}

.nav-item {
  border: 0;
  background: transparent;
  color: var(--muted);
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
}

.nav-item.active { color: var(--forest); background: var(--forest-soft); }

/* Modal */
.modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 60;
  background: rgba(17, 24, 39, 0.55);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 12px;
  overflow-y: auto;
}

.modal-card {
  background: #FFFFFF;
  border-radius: 16px;
  width: 100%;
  max-width: 560px;
  max-height: 90vh;
  overflow-y: auto;
  padding: 18px;
  box-shadow: 0 20px 40px rgba(0, 0, 0, 0.25);
}

.modal-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10px;
}

.modal-head h2 { margin: 0; font-size: 18px; }

.close-x {
  background: #F3F4F6;
  border: 0;
  width: 32px;
  height: 32px;
  border-radius: 50%;
  font-size: 16px;
  cursor: pointer;
}

.cat-heading {
  font-size: 15px;
  font-weight: 700;
  margin: 14px 0 4px;
  color: var(--text);
}

.check-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 4px;
  border-top: 1px solid var(--border);
  cursor: pointer;
}

.cb {
  width: 20px;
  height: 20px;
  border: 1.5px solid #9CA3AF;
  border-radius: 5px;
  display: inline-grid;
  place-items: center;
  font-size: 13px;
  font-weight: 700;
  flex-shrink: 0;
}

.cb.on {
  background: var(--sienna);
  border-color: var(--sienna);
  color: #FFFFFF;
}

.item-card {
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 12px;
  margin-top: 10px;
  background: #FAFAFA;
}

.vat-card {
  background: #F3F4F6;
  border-color: #D1D5DB;
}

.tot-line {
  display: flex;
  justify-content: space-between;
  padding: 6px 0;
  border-top: 1px solid var(--border);
  font-size: 14px;
}

.alert-box {
  margin-top: 12px;
  padding: 10px 12px;
  border-radius: 9px;
  font-size: 13px;
}

.alert-ok { background: var(--ok-bg); color: var(--ok-fg); }
.alert-err { background: var(--err-bg); color: var(--err-fg); }

.toast {
  position: fixed;
  top: 66px;
  right: 14px;
  z-index: 80;
  background: #111827;
  color: #FFFFFF;
  padding: 10px 14px;
  border-radius: 10px;
  font-size: 13px;
  box-shadow: 0 8px 20px rgba(0, 0, 0, 0.2);
  max-width: 340px;
}

.settings-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 14px;
}

.tag-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 8px;
}

.tag {
  background: #F3F4F6;
  border: 1px solid var(--border);
  border-radius: 999px;
  padding: 4px 10px;
  font-size: 12px;
  font-weight: 600;
}

/* ===== v2 additions ===== */
.btn-row { display: flex; gap: 8px; flex-wrap: wrap; }
.filter-row { display: flex; gap: 8px; flex-wrap: wrap; margin: 8px 0 4px; align-items: center; }
.filter-row input { width: auto; flex: 1 1 150px; }

.sync-chip {
  font-size: 11px;
  font-weight: 700;
  padding: 4px 9px;
  border-radius: 999px;
  white-space: nowrap;
  background: rgba(255, 255, 255, 0.16);
  color: #FFFFFF;
}
.sync-ok { background: #16A34A; }
.sync-busy { background: #CA8A04; }
.sync-off { background: #DC2626; }
.sync-local { background: rgba(255, 255, 255, 0.22); }

.loading-wrap { min-height: 60vh; display: grid; place-items: center; color: var(--muted); font-weight: 600; }

.act-cell { white-space: nowrap; }
.icon-btn {
  border: 1px solid var(--border);
  background: #FFFFFF;
  border-radius: 7px;
  padding: 4px 8px;
  font-size: 13px;
  cursor: pointer;
}
.icon-btn:hover { background: #F3F4F6; }
.icon-btn.danger { color: #B91C1C; }

.tag { display: inline-flex; align-items: center; gap: 4px; }
.tag-btn {
  border: 0;
  background: transparent;
  cursor: pointer;
  font-size: 12px;
  padding: 0 2px;
  color: var(--muted);
}
.tag-btn:hover { color: var(--text); }
.tag-btn.danger:hover { color: #B91C1C; }

.list-block { margin-bottom: 4px; }
.list-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.item-group { margin-top: 10px; }
.item-group-title { font-size: 12px; font-weight: 700; color: var(--sienna); margin-bottom: 4px; }
.empty-note { color: var(--muted); font-size: 12px; padding: 6px 0; }

.chart { width: 100%; height: auto; display: block; }
.chart .bar-dep { fill: var(--forest); }
.chart .bar-exp { fill: var(--sienna); }
.chart .grid { stroke: var(--border); stroke-width: 1; }
.chart text { fill: var(--muted); font-size: 11px; font-family: inherit; }
.legend { display: flex; gap: 14px; font-size: 12px; color: var(--muted); margin-top: 6px; }
.legend i { display: inline-block; width: 10px; height: 10px; border-radius: 2px; margin-right: 5px; vertical-align: -1px; }

.update-bar {
  position: fixed;
  left: 12px;
  right: 12px;
  bottom: 138px;
  z-index: 90;
  background: #111827;
  color: #FFFFFF;
  border-radius: 12px;
  padding: 10px 14px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  font-size: 13px;
  box-shadow: 0 10px 24px rgba(0, 0, 0, 0.25);
}

.note-box {
  background: var(--warn-bg);
  color: var(--warn-fg);
  border-radius: 9px;
  padding: 9px 12px;
  font-size: 12px;
  margin-top: 12px;
  text-align: left;
}

input[type="checkbox"] { width: auto; }
.hint { font-size: 12px; color: var(--muted); margin-top: 4px; }

/* Narrow phones: keep the folder name readable in the top bar */
.brand-group { flex: 1 1 auto; }
@media (max-width: 560px) {
  .user-name-txt { display: none; }
  .user-chip { padding: 4px; }
  .topbar { padding: 10px 10px; }
  .top-actions { gap: 5px; }
  .pill-btn { padding: 6px 9px; }
  .sync-chip { font-size: 10px; padding: 3px 7px; }
  .update-bar { bottom: 138px; }
}

