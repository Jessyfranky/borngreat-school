const express = require('express');
const Result = require('../models/Result');
const User = require('../models/User');
const { protect, teacherOnly } = require('../middleware/authMiddleware');

const router = express.Router();

// Only Lower Reception uses the reception report template.
// (Upper Reception and every class above it use the standard CAT/Exam report.)
const RECEPTION_CLASSES = ['Lower Reception'];

// ── Helpers ──────────────────────────────────────────────────────────────────
const has = (v) => v !== '' && v !== null && v !== undefined;

function getGrade(total) {
  if (total >= 70) return 'A';
  if (total >= 60) return 'B';
  if (total >= 50) return 'C';
  if (total >= 45) return 'D';
  if (total >= 40) return 'E';
  return 'F';
}

function getRemark(grade) {
  const map = { A: 'Excellent', B: 'Very Good', C: 'Good', D: 'Fair', E: 'Poor', F: 'Fail' };
  return map[grade] || '';
}

function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

// Turn the teacher's raw rows into clean subjects (total, grade, remark are always derived)
function processSubjects(subjects) {
  return (subjects || [])
    .filter(s => s && String(s.subject || '').trim() && (has(s.cat) || has(s.exam)))
    .map(s => {
      const cat   = has(s.cat)  ? Number(s.cat)  : null;
      const exam  = has(s.exam) ? Number(s.exam) : null;
      const total = (cat || 0) + (exam || 0);
      const grade = getGrade(total);
      return {
        subject:         String(s.subject).trim(),
        cat, exam, total,
        grade,
        remark:          getRemark(grade),
        subjectPosition: '', // filled in by recalculateClass
      };
    });
}

// Total score, student average (total ÷ number of subjects), percentage
function computeTotals(processedSubjects) {
  const scored = processedSubjects.filter(s => s.cat !== null || s.exam !== null);
  const totalScore = scored.reduce((sum, s) => sum + s.total, 0);
  const studentAverage = scored.length > 0 ? Math.round((totalScore / scored.length) * 100) / 100 : 0;
  const totalMarks = scored.length * 100;
  const percentage = totalMarks > 0 ? Math.round((totalScore / totalMarks) * 100) : 0;
  return {
    totalScore,
    studentAverage: String(studentAverage),
    obtainedMarks: totalScore,
    totalMarks,
    percentage,
  };
}

// A saved result is "broken" if it lost its scores (e.g. an Upper Reception report that an
// earlier version saved in the reception format, or any report with no subjects at all).
function isBrokenResult(r) {
  if (r.reportType === 'reception') {
    return !RECEPTION_CLASSES.includes(r.className) || !(r.receptionSubjects || []).length;
  }
  return !(r.subjects || []).length;
}

// Reject impossible scores (CAT is out of 30, Exam is out of 70)
function validateSubjects(subjects) {
  for (const s of subjects || []) {
    if (!s || !String(s.subject || '').trim()) continue;
    const name = String(s.subject).trim();
    if (has(s.cat)) {
      const c = Number(s.cat);
      if (Number.isNaN(c) || c < 0 || c > 30) return `${name}: CAT must be a number from 0 to 30`;
    }
    if (has(s.exam)) {
      const e = Number(s.exam);
      if (Number.isNaN(e) || e < 0 || e > 70) return `${name}: Exam must be a number from 0 to 70`;
    }
  }
  return null;
}

const cleanDomain = (arr) => (arr || []).map(t => ({ trait: t.trait, rating: Number(t.rating) || 0 }));
const cleanReception = (arr) => (arr || []).map(s => ({
  subject:    s.subject || '',
  subSubject: s.subSubject || '',
  remark:     s.remark || '',
}));

// ── POST /api/results — Upload results for a student (teacher only) ─────────
router.post('/', protect, teacherOnly, async (req, res) => {
  try {
    const {
      studentId, term, session, sex,
      subjects, affectiveDomain, psychomotorDomain,
      numberInClass, overallResult,
      receptionSubjects,
      teacherComment, headComment, nextTermBegins, nextTermFee,
    } = req.body;

    if (!studentId || !term || !session) {
      return res.status(400).json({ message: 'Missing required fields' });
    }

    const student = await User.findOne({ studentId: studentId.toUpperCase(), role: 'student' });
    if (!student) return res.status(404).json({ message: 'Student not found' });

    // If a result already exists for this term/session:
    //  - a healthy one blocks the upload (use Edit to change it)
    //  - a broken/empty one is simply replaced by this upload
    let replaceId = null;
    const existing = await Result.findOne({ studentId: studentId.toUpperCase(), term, session });
    if (existing) {
      if (isBrokenResult(existing)) {
        replaceId = existing._id;
      } else {
        return res.status(400).json({
          message: 'A result already exists for this term and session. Use Edit on the Results tab to change it.',
          resultId: existing._id,
        });
      }
    }

    const isReception = RECEPTION_CLASSES.includes(student.className);
    const reportType  = isReception ? 'reception' : 'standard';

    let resultData = {
      student:       student._id,
      studentId:     student.studentId,
      studentName:   student.fullName,
      sex:           sex || '',
      className:     student.className,
      section:       student.section,
      term, session, reportType,
      numberInClass: Number(numberInClass) || undefined,
      teacherComment, headComment, nextTermBegins, nextTermFee,
      uploadedBy:    req.user._id,
      isPublished:   true,
    };

    if (isReception) {
      const rows = cleanReception(receptionSubjects).filter(s => s.subject.trim());
      if (rows.length === 0) {
        return res.status(400).json({ message: 'Add at least one subject with a remark' });
      }
      resultData.receptionSubjects = rows;
    } else {
      const bad = validateSubjects(subjects);
      if (bad) return res.status(400).json({ message: bad });
      const processed = processSubjects(subjects);
      if (processed.length === 0) {
        return res.status(400).json({ message: 'Enter at least one subject score (CAT or Exam) before uploading' });
      }
      resultData = {
        ...resultData,
        subjects:          processed,
        affectiveDomain:   cleanDomain(affectiveDomain),
        psychomotorDomain: cleanDomain(psychomotorDomain),
        ...computeTotals(processed),
        overallResult:     overallResult || 'PASS',
      };
    }

    if (replaceId) await Result.findByIdAndDelete(replaceId);
    const result = await Result.create(resultData);

    if (!isReception) {
      await recalculateClass(result.className, result.term, result.session);
    }

    const updated = await Result.findById(result._id);
    res.status(201).json({ message: 'Result uploaded successfully', result: updated });
  } catch (err) {
    console.error('UPLOAD RESULT ERROR:', err.message);
    res.status(500).json({ message: 'Server error', error: err.message });
  }
});

// ── GET /api/results/my — Student views their own results ──────────────────
router.get('/my', protect, async (req, res) => {
  try {
    if (req.user.role !== 'student') {
      return res.status(403).json({ message: 'This endpoint is for students only' });
    }
    const { term, session } = req.query;
    const filter = { studentId: req.user.studentId, isPublished: true };
    if (term) filter.term = term;
    if (session) filter.session = session;

    const results = await Result.find(filter).sort({ createdAt: -1 });
    res.json({ results });
  } catch (err) {
    res.status(500).json({ message: 'Server error', error: err.message });
  }
});

// ── GET /api/results — Teacher gets results ─────────────────────────────────
router.get('/', protect, teacherOnly, async (req, res) => {
  try {
    const { className, section, term, session, studentId } = req.query;
    const filter = {};
    if (className) filter.className = className;
    if (section)   filter.section   = section;
    if (term)      filter.term      = term;
    if (session)   filter.session   = session;
    if (studentId) filter.studentId = studentId.toUpperCase();

    const results = await Result.find(filter).sort({ studentName: 1 });
    res.json({ results, total: results.length });
  } catch (err) {
    res.status(500).json({ message: 'Server error', error: err.message });
  }
});

// ── PUT /api/results/:id — Edit an uploaded result ──────────────────────────
// Everything that was derived (grades, remarks, totals, averages, positions)
// is recalculated automatically after the edit.
router.put('/:id', protect, teacherOnly, async (req, res) => {
  try {
    const result = await Result.findById(req.params.id);
    if (!result) return res.status(404).json({ message: 'Result not found' });

    const b = req.body;

    // Student name on the report
    let newName = null;
    if (typeof b.studentName === 'string' && b.studentName.trim() && b.studentName.trim() !== result.studentName) {
      newName = b.studentName.trim();
      result.studentName = newName;
    }

    // Simple fields
    ['sex', 'teacherComment', 'headComment', 'nextTermBegins', 'nextTermFee'].forEach(f => {
      if (b[f] !== undefined) result[f] = b[f];
    });
    if (b.numberInClass !== undefined) result.numberInClass = Number(b.numberInClass) || undefined;
    if (b.isPublished !== undefined)   result.isPublished = b.isPublished;

    // A result saved as "reception" for a class that uses the standard report was saved
    // in the wrong format (its scores were lost). Editing it converts it to the standard report.
    if (result.reportType === 'reception' && !RECEPTION_CLASSES.includes(result.className)) {
      if (!Array.isArray(b.subjects) || processSubjects(b.subjects).length === 0) {
        return res.status(400).json({ message: 'This report was saved in the wrong format. Enter the subject scores again, then save.' });
      }
      result.reportType = 'standard';
    }

    if (result.reportType === 'reception') {
      if (Array.isArray(b.receptionSubjects)) result.receptionSubjects = cleanReception(b.receptionSubjects);
    } else {
      if (b.overallResult !== undefined) result.overallResult = b.overallResult;
      if (Array.isArray(b.subjects)) {
        const bad = validateSubjects(b.subjects);
        if (bad) return res.status(400).json({ message: bad });
        const processed = processSubjects(b.subjects);
        if (processed.length === 0) {
          return res.status(400).json({ message: 'Enter at least one subject score' });
        }
        result.subjects = processed;
        Object.assign(result, computeTotals(processed));
      }
      if (Array.isArray(b.affectiveDomain))   result.affectiveDomain   = cleanDomain(b.affectiveDomain);
      if (Array.isArray(b.psychomotorDomain)) result.psychomotorDomain = cleanDomain(b.psychomotorDomain);
    }

    await result.save();

    // Name was corrected: optionally fix the student's account + all their other reports too
    if (newName && b.updateAccountName) {
      await User.updateOne({ studentId: result.studentId, role: 'student' }, { $set: { fullName: newName } });
      await Result.updateMany({ studentId: result.studentId }, { $set: { studentName: newName } });
    }

    if (result.reportType !== 'reception') {
      await recalculateClass(result.className, result.term, result.session);
    }

    const updated = await Result.findById(result._id);
    res.json({ message: 'Result updated', result: updated });
  } catch (err) {
    console.error('EDIT RESULT ERROR:', err.message);
    res.status(500).json({ message: 'Server error', error: err.message });
  }
});

// ── DELETE /api/results/:id — Teacher deletes a result ─────────────────────
router.delete('/:id', protect, teacherOnly, async (req, res) => {
  try {
    const result = await Result.findById(req.params.id);
    if (!result) return res.status(404).json({ message: 'Result not found' });

    const { className, term, session } = result;
    await Result.findByIdAndDelete(req.params.id);
    await recalculateClass(className, term, session);

    res.json({ message: 'Result deleted successfully' });
  } catch (err) {
    res.status(500).json({ message: 'Server error', error: err.message });
  }
});

// ── GET /api/results/:id — Single result ───────────────────────────────────
router.get('/:id', protect, async (req, res) => {
  try {
    const result = await Result.findById(req.params.id);
    if (!result) return res.status(404).json({ message: 'Result not found' });
    if (req.user.role === 'student' && result.studentId !== req.user.studentId) {
      return res.status(403).json({ message: 'Access denied' });
    }
    res.json({ result });
  } catch (err) {
    res.status(500).json({ message: 'Server error', error: err.message });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// FULL CLASS RECALCULATION — runs after every upload / edit / delete
//   1. Subject positions (rank students per subject in this class/term/session)
//   2. Overall class position (by percentage)
//   3. Class average (mean of every student's average)
// ─────────────────────────────────────────────────────────────────────────────
async function recalculateClass(className, term, session) {
  const results = await Result.find({ className, term, session, isPublished: true, reportType: 'standard' });
  if (results.length === 0) return;

  // ── 1. Subject positions ──
  const subjectNames = [...new Set(results.flatMap(r => r.subjects.map(s => s.subject)))];

  for (const subjectName of subjectNames) {
    const entries = results
      .map(r => {
        const subj = r.subjects.find(s => s.subject === subjectName);
        if (!subj || (subj.cat === null && subj.exam === null)) return null;
        return { resultId: r._id, subjIndex: r.subjects.indexOf(subj), total: subj.total };
      })
      .filter(Boolean)
      .sort((a, b) => b.total - a.total); // highest first

    // Ties share a position
    let pos = 1;
    for (let i = 0; i < entries.length; i++) {
      if (i > 0 && entries[i].total < entries[i - 1].total) pos = i + 1;
      entries[i].position = pos;
    }

    for (const entry of entries) {
      await Result.updateOne(
        { _id: entry.resultId },
        { $set: { [`subjects.${entry.subjIndex}.subjectPosition`]: ordinal(entry.position) } }
      );
    }
  }

  // ── 2 & 3. Class position + class average ──
  const refreshed = await Result.find({ className, term, session, isPublished: true, reportType: 'standard' })
    .sort({ percentage: -1 });

  const validAverages = refreshed
    .map(r => parseFloat(r.studentAverage))
    .filter(v => !isNaN(v) && v > 0);
  const classAverage = validAverages.length > 0
    ? (validAverages.reduce((a, b) => a + b, 0) / validAverages.length).toFixed(2)
    : '0';

  let pos = 1;
  for (let i = 0; i < refreshed.length; i++) {
    if (i > 0 && refreshed[i].percentage < refreshed[i - 1].percentage) pos = i + 1;
    await Result.findByIdAndUpdate(refreshed[i]._id, {
      position:     pos,
      classSize:    refreshed.length,
      classAverage: classAverage,
    });
  }
}

module.exports = router;
