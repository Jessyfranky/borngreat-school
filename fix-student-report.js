// Run from your school-portal folder:  node fix-student-report.js
// Fixes the student report card (client/src/pages/StudentDashboard.js):
//   1. Upper Reception gets the "RECEPTION TERMINAL REPORT" heading
//   2. If a report has no subject scores saved, show a clear notice instead of an empty report
// Safe to run twice.
const fs = require('fs');
const path = require('path');

const file = path.resolve('client/src/pages/StudentDashboard.js');
if (!fs.existsSync(file)) {
  console.log('✗ client/src/pages/StudentDashboard.js not found — run this from the school-portal folder');
  process.exit(1);
}

let s = fs.readFileSync(file, 'utf8');
const nl = s.includes('\r\n') ? '\r\n' : '\n';
let changed = false;

// 1 ── heading for Upper Reception ───────────────────────────────────────────
if (s.includes("startsWith('Upper Reception')")) {
  console.log('• heading: already handles Upper Reception');
} else {
  const re = /([ \t]*)if \(selectedResult\.reportType === 'reception'\) return 'RECEPTION TERMINAL REPORT';(\r?\n)/;
  if (re.test(s)) {
    s = s.replace(re, (full, indent, eol) =>
      full + `${indent}if (cn.startsWith('Upper Reception')) return 'RECEPTION TERMINAL REPORT';${eol}`);
    console.log('✓ heading: Upper Reception now shows RECEPTION TERMINAL REPORT');
    changed = true;
  } else {
    console.log("✗ heading: couldn't find the report heading line — paste StudentDashboard.js to me");
  }
}

// 2 ── notice when a report has no scores ────────────────────────────────────
if (s.includes('were not saved correctly')) {
  console.log('• notice: already present');
} else {
  const re = /([ \t]*)\{\/\*[^*]*RECEPTION TEMPLATE[^*]*\*\/\}/;
  const m = s.match(re);
  if (m) {
    const ind = m[1];
    const block = [
      `{((selectedResult.reportType === 'reception' && !(selectedResult.receptionSubjects || []).length) ||`,
      `  (selectedResult.reportType !== 'reception' && !(selectedResult.subjects || []).length)) && (`,
      `  <div style={{ margin: '12px 20px', padding: '10px 14px', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 8, color: '#991b1b', fontSize: '0.85rem' }}>`,
      `    <strong>Subject scores for this report were not saved correctly.</strong> Please ask your class teacher to re-enter them.`,
      `  </div>`,
      `)}`,
      ``,
    ].map((l, i) => (i === 0 || l === '' ? l : ind + l)).join(nl);
    s = s.replace(re, () => ind + block + ind + m[0].trimStart());
    console.log('✓ notice: warning shown when a report has no scores');
    changed = true;
  } else {
    console.log("✗ notice: couldn't find the RECEPTION TEMPLATE marker — paste StudentDashboard.js to me");
  }
}

if (changed) fs.writeFileSync(file, s, 'utf8');
