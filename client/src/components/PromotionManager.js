import { useState, useEffect, useCallback } from 'react';
import axios from 'axios';
import { useAuth } from '../context/AuthContext';
import '../styles/PromotionManager.css';

const CLASS_ORDER = [
  'Lower Reception', 'Upper Reception',
  'Nursery 1', 'Nursery 2',
  'Grade 1', 'Grade 2', 'Grade 3', 'Grade 4', 'Grade 5',
  'JSS 1', 'JSS 2', 'JSS 3',
  'SS 1', 'SS 2', 'SS 3',
];
const nextClassOf = (c) => {
  const i = CLASS_ORDER.indexOf(c);
  return i >= 0 && i < CLASS_ORDER.length - 1 ? CLASS_ORDER[i + 1] : '';
};

// The session that has just ended (e.g. in Jul/Aug/Sep 2026 -> 2025/2026)
const defaultSession = () => { const y = new Date().getFullYear(); return `${y - 1}/${y}`; };
const sessionOptions = () => {
  const y = new Date().getFullYear();
  return Array.from({ length: 5 }, (_, i) => `${y - 4 + i}/${y - 3 + i}`).reverse();
};

const ARCHIVE_REASONS = ['Graduated', 'Transferred', 'Withdrawn', 'Other'];
const NOT_READY = 'The promotion service is not available on the server yet. Make sure promotion.js is registered in server.js and the latest version is deployed.';

export default function PromotionManager({ onClose }) {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const myClasses = user?.classes?.length ? CLASS_ORDER.filter(c => user.classes.includes(c)) : CLASS_ORDER;

  const [tab, setTab]             = useState('promote');
  const [className, setClassName] = useState('');
  const [session, setSession]     = useState(defaultSession());
  const [toClass, setToClass]     = useState('');
  const [reason, setReason]       = useState('Graduated');
  const [force, setForce]         = useState(false);
  const [students, setStudents]   = useState([]);
  const [selected, setSelected]   = useState(new Set());
  const [archived, setArchived]   = useState([]);
  const [archClass, setArchClass] = useState('');
  const [archSearch, setArchSearch] = useState('');
  const [loading, setLoading]     = useState(false);
  const [busy, setBusy]           = useState(false);
  const [msg, setMsg]             = useState(null);

  const loadStudents = useCallback(async () => {
    if (!className) { setStudents([]); return; }
    setLoading(true);
    try {
      const { data } = await axios.get('/api/promotion/students', { params: { className, session } });
      if (!Array.isArray(data?.students)) throw new Error(NOT_READY);
      setStudents(data.students);
      // pre-select everyone who has a Third Term result
      setSelected(new Set(data.students.filter(s => s.thirdTermDone).map(s => s._id)));
    } catch (err) {
      setStudents([]);
      setMsg({ type: 'error', text: err?.response?.data?.message || err.message || 'Failed to load students' });
    } finally { setLoading(false); }
  }, [className, session]);

  const loadArchived = useCallback(async () => {
    setLoading(true);
    try {
      const params = {};
      if (archClass)  params.className = archClass;
      if (archSearch) params.search = archSearch;
      const { data } = await axios.get('/api/promotion/archived', { params });
      if (!Array.isArray(data?.students)) throw new Error(NOT_READY);
      setArchived(data.students);
    } catch (err) {
      setArchived([]);
      setMsg({ type: 'error', text: err?.response?.data?.message || err.message || 'Failed to load archived students' });
    }
    finally { setLoading(false); }
  }, [archClass, archSearch]);

  useEffect(() => { if (tab === 'promote') loadStudents(); }, [tab, loadStudents]);
  useEffect(() => { if (tab === 'archived') loadArchived(); }, [tab, loadArchived]);

  const pickClass = (c) => {
    setClassName(c);
    setToClass(nextClassOf(c));
    setMsg(null);
  };

  const toggle = (id) => {
    const n = new Set(selected);
    n.has(id) ? n.delete(id) : n.add(id);
    setSelected(n);
  };
  const allSelected = students.length > 0 && selected.size === students.length;
  const toggleAll = () => setSelected(allSelected ? new Set() : new Set(students.map(s => s._id)));

  const promote = async () => {
    if (!toClass) return;
    if (!window.confirm(`Promote ${selected.size} student(s) from ${className} to ${toClass}?\n\nTheir login details and all previous results stay the same.`)) return;
    setBusy(true); setMsg(null);
    try {
      const { data } = await axios.post('/api/promotion/promote', {
        studentIds: [...selected], toClass, session, force,
      });
      const skippedText = data.skipped?.length
        ? ` Skipped: ${data.skipped.map(s => `${s.fullName} (${s.reason})`).join('; ')}`
        : '';
      setMsg({ type: data.skipped?.length ? 'warn' : 'success', text: data.message + '.' + skippedText });
      loadStudents();
    } catch (err) {
      setMsg({ type: 'error', text: err?.response?.data?.message || 'Promotion failed' });
    } finally { setBusy(false); }
  };

  const archive = async () => {
    if (!window.confirm(`Archive ${selected.size} student(s) as "${reason}"?\n\nThey will no longer be able to log in or appear in class lists. Their results are kept.`)) return;
    setBusy(true); setMsg(null);
    try {
      const { data } = await axios.post('/api/promotion/archive', { studentIds: [...selected], reason });
      setMsg({ type: 'success', text: data.message + '.' });
      loadStudents();
    } catch (err) {
      setMsg({ type: 'error', text: err?.response?.data?.message || 'Archive failed' });
    } finally { setBusy(false); }
  };

  const restore = async (id, name) => {
    if (!window.confirm(`Restore ${name}? They will be able to log in again.`)) return;
    try {
      await axios.post('/api/promotion/restore', { studentIds: [id] });
      loadArchived();
    } catch (err) {
      setMsg({ type: 'error', text: err?.response?.data?.message || 'Restore failed' });
    }
  };

  return (
    <div className="modal-overlay" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="modal-box modal-xl">
        <div className="modal-header">
          <h2><i className="fa-solid fa-graduation-cap"></i> Promotion &amp; Archive</h2>
          <button className="modal-close" onClick={onClose}>✕</button>
        </div>

        <div className="promo-tabs">
          <button className={tab === 'promote' ? 'active' : ''} onClick={() => { setTab('promote'); setMsg(null); }}>Promote / Archive</button>
          <button className={tab === 'archived' ? 'active' : ''} onClick={() => { setTab('archived'); setMsg(null); }}>Archived Students</button>
        </div>

        {msg && <div className={`promo-msg ${msg.type}`}>{msg.text}</div>}

        {tab === 'promote' && (
          <>
            <div className="promo-controls">
              <div className="form-group">
                <label>Class</label>
                <select value={className} onChange={e => pickClass(e.target.value)}>
                  <option value="">Select class</option>
                  {myClasses.map(c => <option key={c}>{c}</option>)}
                </select>
              </div>
              <div className="form-group">
                <label>Session just completed</label>
                <select value={session} onChange={e => setSession(e.target.value)}>
                  {sessionOptions().map(s => <option key={s}>{s}</option>)}
                </select>
              </div>
              <div className="form-group">
                <label>Promote to</label>
                {nextClassOf(className) || !className ? (
                  <select value={toClass} onChange={e => setToClass(e.target.value)} disabled={!className}>
                    <option value="">Select class</option>
                    {CLASS_ORDER.filter(c => c !== className).map(c => <option key={c}>{c}</option>)}
                  </select>
                ) : (
                  <input value="Final class — archive as Graduated" disabled />
                )}
              </div>
            </div>

            {className && (
              loading ? <div className="loader"><div className="spinner"></div></div> :
              students.length === 0 ? <p className="promo-empty">No active students in {className}.</p> : (
                <>
                  <div className="table-wrapper">
                    <table>
                      <thead>
                        <tr>
                          <th style={{ width: 40 }}><input type="checkbox" checked={allSelected} onChange={toggleAll} /></th>
                          <th>Student ID</th>
                          <th>Name</th>
                          <th>Third Term {session}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {students.map(s => (
                          <tr key={s._id}>
                            <td><input type="checkbox" checked={selected.has(s._id)} onChange={() => toggle(s._id)} /></td>
                            <td><code className="id-code">{s.studentId}</code></td>
                            <td><strong>{s.fullName}</strong></td>
                            <td>
                              {s.thirdTermDone
                                ? <span className="badge badge-green">Result uploaded</span>
                                : <span className="badge badge-red">Missing</span>}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <label className="promo-force">
                    <input type="checkbox" checked={force} onChange={e => setForce(e.target.checked)} />
                    Promote even if the Third Term result is missing
                  </label>

                  <div className="promo-actions">
                    <button className="btn btn-primary" disabled={busy || selected.size === 0 || !toClass} onClick={promote}>
                      <i className="fa-solid fa-arrow-up-right-dots"></i> Promote {selected.size} selected
                    </button>
                    <div className="promo-archive-group">
                      <select value={reason} onChange={e => setReason(e.target.value)}>
                        {ARCHIVE_REASONS.map(r => <option key={r}>{r}</option>)}
                      </select>
                      <button className="btn btn-outline" disabled={busy || selected.size === 0} onClick={archive}>
                        <i className="fa-solid fa-box-archive"></i> Archive {selected.size} selected
                      </button>
                    </div>
                  </div>
                </>
              )
            )}
          </>
        )}

        {tab === 'archived' && (
          <>
            <div className="promo-controls">
              <div className="form-group">
                <label>Last class</label>
                <select value={archClass} onChange={e => setArchClass(e.target.value)}>
                  <option value="">All classes</option>
                  {myClasses.map(c => <option key={c}>{c}</option>)}
                </select>
              </div>
              <div className="form-group">
                <label>Search</label>
                <input placeholder="Search by name..." value={archSearch} onChange={e => setArchSearch(e.target.value)} />
              </div>
            </div>
            {loading ? <div className="loader"><div className="spinner"></div></div> :
             archived.length === 0 ? <p className="promo-empty">No archived students.</p> : (
              <div className="table-wrapper">
                <table>
                  <thead>
                    <tr><th>Student ID</th><th>Name</th><th>Last class</th><th>Reason</th><th>Archived on</th>{isAdmin && <th></th>}</tr>
                  </thead>
                  <tbody>
                    {archived.map(s => (
                      <tr key={s._id}>
                        <td><code className="id-code">{s.studentId}</code></td>
                        <td><strong>{s.fullName}</strong></td>
                        <td>{s.archivedClass || '—'}</td>
                        <td>{s.archiveReason || '—'}</td>
                        <td>{s.archivedAt ? new Date(s.archivedAt).toLocaleDateString('en-GB') : '—'}</td>
                        {isAdmin && (
                          <td><button className="btn btn-outline btn-sm" onClick={() => restore(s._id, s.fullName)}>Restore</button></td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
