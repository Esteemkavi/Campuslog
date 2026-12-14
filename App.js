import React, { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  SafeAreaView,
  ScrollView,
  Share,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as ImagePicker from 'expo-image-picker';
import * as Crypto from 'expo-crypto';

const STORAGE_KEY = 'campus-records-v1';
const ACTIVE_STUDENT_KEY = 'campus-active-student-v1';
const ATTENDANCE_STORAGE_KEY = 'campus-self-attendance-v1';
const TIMETABLE_STORAGE_KEY = 'campus-timetable-v1';
const DAYS = [{ key: 'Mon', label: 'Monday' }, { key: 'Tue', label: 'Tuesday' }, { key: 'Wed', label: 'Wednesday' }, { key: 'Thu', label: 'Thursday' }, { key: 'Fri', label: 'Friday' }, { key: 'Sat', label: 'Saturday' }];
const dayLabel = key => DAYS.find(d => d.key === key)?.label || key;
const todayDayKey = (date = new Date()) => [null, 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][date.getDay()];
const isValidTime = t => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(t || ''));
const toMinutes = t => { const [h, m] = String(t).split(':').map(Number); return h * 60 + m; };
const formatTimeInput = text => { const d = String(text).replace(/\D/g, '').slice(0, 4); return d.length <= 2 ? d : `${d.slice(0, 2)}:${d.slice(2)}`; };
const displayTime = t => { if (!isValidTime(t)) return t || ''; const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
const periodsForDay = (periods, day) => periods.filter(p => p.day === day).sort((a, b) => toMinutes(a.start) - toMinutes(b.start));
// Classifies today's periods against the current time: 'now', 'next' (first upcoming) or 'done'.
function periodStatuses(dayPeriods, date = new Date()) {
  const nowMin = date.getHours() * 60 + date.getMinutes();
  const statuses = {};
  let nextFound = false;
  dayPeriods.forEach(p => {
    if (toMinutes(p.start) <= nowMin && nowMin < toMinutes(p.end)) statuses[p.id] = 'now';
    else if (toMinutes(p.end) <= nowMin) statuses[p.id] = 'done';
    else if (!nextFound) { statuses[p.id] = 'next'; nextFound = true; }
  });
  return statuses;
}
function useMinuteClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const timer = setInterval(() => setNow(new Date()), 60000); return () => clearInterval(timer); }, []);
  return now;
}
const COLORS = { ink: '#162A35', muted: '#71808A', teal: '#167C72', pale: '#E8F4F0', line: '#E7ECEB', canvas: '#F6F8F7', white: '#FFFFFF', orange: '#D48A43' };
const emptySemesters = () => Array.from({ length: 6 }, (_, i) => ({ semester: i + 1, subjects: [] }));
const localDateKey = (date = new Date()) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const totals = (subjects = []) => subjects.reduce((a, s) => ({ mark: a.mark + Number(s.mark || 0), max: a.max + Number(s.max || 0) }), { mark: 0, max: 0 });
const pct = (subjects = []) => { const t = totals(subjects); return t.max ? Math.round(t.mark / t.max * 100) : 0; };
const allSubjects = student => (student.semesters || []).flatMap(s => s.subjects || []);
const normalizeEmail = email => String(email || '').trim().toLowerCase();
// Old web photos were saved as blob: links, which stop working after a reload.
const usablePhoto = uri => !!uri && !String(uri).startsWith('blob:');

function validateStudentProfile(values, students, excludeId = null) {
  const cleaned = { ...values, name: String(values.name || '').trim(), registerNo: String(values.registerNo || '').trim(), email: String(values.email || '').trim(), admissionYear: String(values.admissionYear || '').trim(), phone: String(values.phone || '').trim() };
  const errors = {};
  if (!cleaned.name) errors.name = 'Enter your name.';
  else if (cleaned.name.length < 2) errors.name = 'Name must contain at least 2 characters.';
  if (!cleaned.registerNo) errors.registerNo = 'Enter your register number.';
  else if (cleaned.registerNo.length < 2) errors.registerNo = 'Register number must contain at least 2 characters.';
  if (!cleaned.email) errors.email = 'Enter your email address.';
  else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleaned.email)) errors.email = 'Enter a valid email address, such as name@example.com.';
  const thisYear = new Date().getFullYear();
  if (cleaned.admissionYear && (!/^\d{4}$/.test(cleaned.admissionYear) || Number(cleaned.admissionYear) < 1990 || Number(cleaned.admissionYear) > thisYear + 1)) errors.admissionYear = `Enter a four-digit year between 1990 and ${thisYear + 1}.`;
  const phoneDigits = cleaned.phone.replace(/\D/g, '');
  if (cleaned.phone && (phoneDigits.length < 7 || phoneDigits.length > 15)) errors.phone = 'Enter a phone number with 7 to 15 digits.';
  const duplicateRegister = students.find(s => s.id !== excludeId && String(s.registerNo || '').trim().toLowerCase() === cleaned.registerNo.toLowerCase());
  if (duplicateRegister) errors.registerNo = 'This register number already has a local profile. Sign up with it to claim that profile.';
  const duplicateEmail = students.find(s => s.id !== excludeId && normalizeEmail(s.email) === normalizeEmail(cleaned.email));
  if (duplicateEmail) errors.email = 'This email already has a local account. Sign in instead.';
  return { cleaned, errors };
}

export default function App() {
  const { width: windowWidth } = useWindowDimensions();
  const compactNavigation = windowWidth < 760;
  const [students, setStudents] = useState([]);
  const [ready, setReady] = useState(false);
  const [activeStudentId, setActiveStudentId] = useState(null);
  const [attendanceOwnerId, setAttendanceOwnerId] = useState(null);
  const [dailyAttendance, setDailyAttendance] = useState({ entries: [], promptedDate: null });
  const [dailyPromptVisible, setDailyPromptVisible] = useState(false);
  const [dailySubject, setDailySubject] = useState('Daily attendance');
  const [dailySubjectError, setDailySubjectError] = useState('');
  const [activeSection, setActiveSection] = useState('dashboard');
  const [modal, setModal] = useState(null);
  const [timetable, setTimetable] = useState([]);
  const [timetableOwnerId, setTimetableOwnerId] = useState(null);

  useEffect(() => {
    Promise.all([AsyncStorage.getItem(STORAGE_KEY), AsyncStorage.getItem(ACTIVE_STUDENT_KEY)]).then(([rawStudents, activeId]) => {
      const savedStudents = rawStudents ? JSON.parse(rawStudents) : [];
      const safeStudents = Array.isArray(savedStudents) ? savedStudents : [];
      setStudents(safeStudents);
      setActiveStudentId(safeStudents.some(student => student.id === activeId) ? activeId : null);
    }).catch(() => {}).finally(() => setReady(true));
  }, []);
  useEffect(() => { if (ready) AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(students)).catch(() => {}); }, [students, ready]);
  useEffect(() => {
    if (!activeStudentId) { setDailyAttendance({ entries: [], promptedDate: null }); setAttendanceOwnerId(null); return; }
    setAttendanceOwnerId(null);
    AsyncStorage.getItem(`${ATTENDANCE_STORAGE_KEY}:${activeStudentId}`).then(raw => {
      if (raw) {
        const saved = JSON.parse(raw);
        setDailyAttendance({ entries: Array.isArray(saved.entries) ? saved.entries : [], promptedDate: saved.promptedDate || null });
      } else setDailyAttendance({ entries: [], promptedDate: null });
    }).catch(() => setDailyAttendance({ entries: [], promptedDate: null })).finally(() => setAttendanceOwnerId(activeStudentId));
  }, [activeStudentId]);
  useEffect(() => { if (activeStudentId && attendanceOwnerId === activeStudentId) AsyncStorage.setItem(`${ATTENDANCE_STORAGE_KEY}:${activeStudentId}`, JSON.stringify(dailyAttendance)).catch(() => {}); }, [dailyAttendance, activeStudentId, attendanceOwnerId]);
  useEffect(() => {
    if (!activeStudentId) { setTimetable([]); setTimetableOwnerId(null); return; }
    setTimetableOwnerId(null);
    AsyncStorage.getItem(`${TIMETABLE_STORAGE_KEY}:${activeStudentId}`).then(raw => {
      const saved = raw ? JSON.parse(raw) : null;
      setTimetable(Array.isArray(saved?.periods) ? saved.periods : []);
    }).catch(() => setTimetable([])).finally(() => setTimetableOwnerId(activeStudentId));
  }, [activeStudentId]);
  useEffect(() => { if (activeStudentId && timetableOwnerId === activeStudentId) AsyncStorage.setItem(`${TIMETABLE_STORAGE_KEY}:${activeStudentId}`, JSON.stringify({ periods: timetable })).catch(() => {}); }, [timetable, activeStudentId, timetableOwnerId]);
  // Picks the class happening now, else the latest one already started today, else today's first class.
  const suggestedAttendanceSubject = () => {
    const today = periodsForDay(timetable, todayDayKey());
    if (!today.length) return 'Daily attendance';
    const nowMin = new Date().getHours() * 60 + new Date().getMinutes();
    const started = today.filter(p => toMinutes(p.start) <= nowMin);
    return (started[started.length - 1] || today[0]).subject;
  };
  useEffect(() => {
    if (!ready || !activeStudentId || attendanceOwnerId !== activeStudentId || timetableOwnerId !== activeStudentId || modal) return;
    if (dailyAttendance.promptedDate !== localDateKey()) {
      setDailySubject(suggestedAttendanceSubject());
      setDailySubjectError('');
      setDailyPromptVisible(true);
    }
  }, [ready, activeStudentId, attendanceOwnerId, timetableOwnerId, modal, dailyAttendance.promptedDate]);
  const activeStudent = students.find(student => student.id === activeStudentId);
  const mySubjects = activeStudent ? allSubjects(activeStudent) : [];
  const myMarksTotal = totals(mySubjects);
  const myProgress = mySubjects.length ? pct(mySubjects) : 0;

  const saveStudent = values => {
    if (!activeStudentId) return { form: 'Sign in before editing your profile.' };
    const { cleaned, errors } = validateStudentProfile(values, students, activeStudentId);
    if (Object.keys(errors).length) return errors;
    setStudents(prev => prev.map(student => student.id === activeStudentId ? { ...student, ...cleaned } : student));
    setModal(null);
  };
  const loginStudent = async ({ email, password }) => {
    const account = students.find(student => normalizeEmail(student.email) === normalizeEmail(email));
    if (!account) return { form: 'No local account uses that email. Create your student account first.' };
    if (!account.passwordSalt || !account.passwordHash) return { form: 'This older local profile needs account setup. Create an account using the same register number to keep its marks.' };
    const passwordHash = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, `${account.passwordSalt}:${password}`);
    if (passwordHash !== account.passwordHash) return { form: 'Email or password is incorrect.' };
    setActiveStudentId(account.id);
    setActiveSection('dashboard');
    await AsyncStorage.setItem(ACTIVE_STUDENT_KEY, account.id);
    return null;
  };
  const registerStudent = async (values, password) => {
    const email = String(values.email || '').trim();
    const errors = {};
    if (!email) errors.email = 'Enter your email address.';
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.email = 'Enter a valid email address.';
    if (!password || password.length < 8) errors.password = 'Use a password with at least 8 characters.';
    const legacy = students.find(student => normalizeEmail(student.email) === normalizeEmail(email) && (!student.passwordHash || !student.passwordSalt));
    const duplicateAccount = students.find(student => student.id !== legacy?.id && normalizeEmail(student.email) === normalizeEmail(email));
    if (duplicateAccount) errors.email = 'This email already has an account. Sign in instead.';
    if (Object.keys(errors).length) return errors;
    const id = legacy?.id || Crypto.randomUUID();
    const passwordSalt = Crypto.randomUUID();
    const passwordHash = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, `${passwordSalt}:${password}`);
    const account = { ...legacy, name: legacy?.name || '', registerNo: legacy?.registerNo || '', department: legacy?.department || '', className: legacy?.className || '', admissionYear: legacy?.admissionYear || '', year: legacy?.year || '', phone: legacy?.phone || '', email, id, passwordSalt, passwordHash, semesters: legacy?.semesters || emptySemesters() };
    if (legacy) setStudents(prev => prev.map(student => student.id === legacy.id ? account : student));
    else setStudents(prev => [account, ...prev]);
    setActiveStudentId(id);
    setActiveSection('dashboard');
    await AsyncStorage.setItem(ACTIVE_STUDENT_KEY, id);
    return null;
  };
  const signOut = async () => {
    setDailyPromptVisible(false);
    setModal(null);
    setActiveStudentId(null);
    setActiveSection('dashboard');
    await AsyncStorage.removeItem(ACTIVE_STUDENT_KEY).catch(() => {});
  };
  const saveSemester = (semester, subjects) => {
    draftSemester(semester, subjects);
    setModal(null);
  };
  const draftSemester = (semester, subjects) => {
    setStudents(prev => prev.map(s => s.id !== activeStudentId ? s : { ...s, semesters: s.semesters.map(x => x.semester === semester ? { semester, subjects } : x) }));
  };
  const dismissDailyPrompt = () => {
    setDailyAttendance(prev => ({ ...prev, promptedDate: localDateKey() }));
    setDailyPromptVisible(false);
  };
  const saveDailyAttendance = status => {
    const subject = dailySubject.trim();
    if (!subject) { setDailySubjectError('Enter the subject or activity name.'); return; }
    const date = localDateKey();
    setDailyAttendance(prev => ({
      promptedDate: date,
      entries: [{ id: `${date}-${Date.now()}`, date, subject, status }, ...prev.entries.filter(entry => entry.date !== date)],
    }));
    setDailyPromptVisible(false);
  };
  const selectSection = section => {
    setActiveSection(section);
  };
  const savePeriod = period => {
    setTimetable(prev => prev.some(p => p.id === period.id) ? prev.map(p => p.id === period.id ? period : p) : [...prev, { ...period, id: period.id || Crypto.randomUUID() }]);
    setModal(null);
  };
  const deletePeriod = id => {
    setTimetable(prev => prev.filter(p => p.id !== id));
    setModal(null);
  };
  // Replaces the target day's periods with copies of the source day; returns the replaced periods for undo.
  const copyDay = (from, to) => {
    const replaced = timetable.filter(p => p.day === to);
    const copies = timetable.filter(p => p.day === from).map(p => ({ ...p, id: Crypto.randomUUID(), day: to }));
    setTimetable(prev => [...prev.filter(p => p.day !== to), ...copies]);
    return replaced;
  };
  const restoreDay = (day, periods) => setTimetable(prev => [...prev.filter(p => p.day !== day), ...periods]);
  // Backup holds only this student's own data; login details (email, password hash) are never included.
  const makeBackup = () => {
    const { passwordSalt, passwordHash, id, email, ...profile } = activeStudent || {};
    return { app: 'campuslog', version: 1, exportedAt: new Date().toISOString(), student: profile, attendance: dailyAttendance, timetable: { periods: timetable } };
  };
  // Applies a validated backup to the signed-in account and returns the previous data so it can be undone.
  const applyBackup = backup => {
    const previous = makeBackup();
    setStudents(prev => prev.map(s => s.id !== activeStudentId ? s : { ...s, ...backup.student, id: s.id, email: s.email, passwordSalt: s.passwordSalt, passwordHash: s.passwordHash }));
    setDailyAttendance({ entries: backup.attendance.entries, promptedDate: backup.attendance.promptedDate || null });
    setTimetable(backup.timetable.periods);
    return previous;
  };

  let sectionContent;
  if (activeSection === 'dashboard') {
    sectionContent = <DashboardSection student={activeStudent} subjectCount={mySubjects.length} marks={myMarksTotal.mark} maxMarks={myMarksTotal.max} percentage={myProgress} timetable={timetable} onOpenTimetable={() => selectSection('timetable')} />;
  } else if (activeSection === 'timetable') {
    sectionContent = <TimetableSection periods={timetable} onAdd={day => setModal({ type: 'period', day })} onEdit={period => setModal({ type: 'period', value: period, day: period.day })} onCopyDay={copyDay} onRestoreDay={restoreDay} />;
  } else if (activeSection === 'profile') {
    sectionContent = <Detail student={activeStudent} onBack={() => selectSection('dashboard')} onEdit={() => setModal({ type: 'student', value: activeStudent })} onSemester={semester => setModal({ type: 'semester', semester, subjects: activeStudent.semesters?.[semester - 1]?.subjects || [] })} backLabel="‹  Dashboard" />;
  } else if (activeSection === 'attendance') {
    sectionContent = <AttendanceSection entries={dailyAttendance.entries} onMarkToday={() => { setDailySubject(suggestedAttendanceSubject()); setDailySubjectError(''); setDailyPromptVisible(true); }} />;
  } else if (activeSection === 'results') {
    sectionContent = <ResultsSection student={activeStudent} />;
  } else if (activeSection === 'reports') {
    sectionContent = <ReportsSection student={activeStudent} entries={dailyAttendance.entries} timetable={timetable} />;
  } else if (activeSection === 'backup') {
    sectionContent = <BackupSection student={activeStudent} makeBackup={makeBackup} applyBackup={applyBackup} />;
  } else {
    sectionContent = <FeaturePlaceholder eyebrow="FINAL PROJECT PHASE" title="Cloud sync" text="Supabase connection is planned as the final phase, after the local features and project documentation are complete." />;
  }

  return <SafeAreaView style={styles.safe}>
    <StatusBar barStyle="dark-content" backgroundColor={COLORS.canvas} />
    {!ready ? <View style={styles.authLoading}><Text style={styles.authLoadingText}>Loading your profile...</Text></View> : !activeStudent ?
      <StudentAuthScreen students={students} onLogin={loginStudent} onRegister={registerStudent} /> :
      <View style={[styles.appLayout, compactNavigation && styles.compactLayout]}>
        {compactNavigation
          ? <CompactNavigation activeSection={activeSection} onSelect={selectSection} onLogout={signOut} />
          : <SideNavigation activeSection={activeSection} onSelect={selectSection} onLogout={signOut} />}
        <View style={[styles.contentArea, compactNavigation && styles.contentAreaCompact]}>{sectionContent}</View>
      </View>}
    {activeStudent ? <>
      <Modal visible={!!modal} transparent animationType="slide" onRequestClose={() => setModal(null)}>
        {modal?.type === 'student' ? <StudentForm value={modal.value || activeStudent} onClose={() => setModal(null)} onSave={saveStudent} /> : modal?.type === 'semester' ? <SemesterForm semester={modal.semester} subjects={modal.subjects} onClose={() => setModal(null)} onDraft={draftSemester} onSave={rows => saveSemester(modal.semester, rows)} /> : modal?.type === 'period' ? <PeriodForm value={modal.value} day={modal.day} periods={timetable} onClose={() => setModal(null)} onSave={savePeriod} onDelete={deletePeriod} /> : null}
      </Modal>
      <Modal visible={dailyPromptVisible} transparent animationType="fade" onRequestClose={dismissDailyPrompt}>
        <DailyAttendancePrompt subject={dailySubject} onSubjectChange={text => { setDailySubject(text); setDailySubjectError(''); }} subjectError={dailySubjectError} onPresent={() => saveDailyAttendance('Present')} onAbsent={() => saveDailyAttendance('Absent')} onCancel={dismissDailyPrompt} />
      </Modal>
    </> : null}
  </SafeAreaView>;
}

function StudentAuthScreen({ students, onLogin, onRegister }) {
  const [mode, setMode] = useState('login');
  const [form, setForm] = useState({ email: '' });
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const set = key => text => { setForm(prev => ({ ...prev, [key]: text })); setErrors(prev => ({ ...prev, [key]: undefined, form: undefined })); };
  const submit = async () => {
    setBusy(true);
    setErrors({});
    try {
      if (mode === 'login') {
        const result = await onLogin({ email: form.email, password });
        if (result) setErrors(typeof result === 'string' ? { form: result } : result);
      } else {
        const result = await onRegister(form, password);
        if (result) setErrors(result);
      }
    } catch {
      setErrors({ form: 'Could not complete sign-in. Please try again.' });
    } finally { setBusy(false); }
  };
  const switchMode = next => { setMode(next); setErrors({}); setPassword(''); };
  const oldProfile = mode === 'register' && form.email.trim() ? students.find(student => normalizeEmail(student.email) === normalizeEmail(form.email) && (!student.passwordHash || !student.passwordSalt)) : null;
  const { width: authWidth } = useWindowDimensions();
  const wideAuth = authWidth >= 900;
  const [showPassword, setShowPassword] = useState(false);
  const isLogin = mode === 'login';
  return <KeyboardAvoidingView style={styles.authRoot} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <ScrollView contentContainerStyle={[styles.authPage, wideAuth && styles.authPageWide]} keyboardShouldPersistTaps="handled">
      <View style={[styles.authShell, wideAuth && styles.authShellWide]}>
        {wideAuth ? <View style={styles.authHero}>
          <View style={styles.authHeroBrand}><Image source={require('./assets/brand-mark.png')} style={styles.authHeroLogo} /><Text style={styles.authHeroBrandText}>CAMPUS<Text style={{ color: '#9FE3D6' }}>LOG</Text></Text></View>
          <View>
            <Text style={styles.authHeroTitle}>Your marks, attendance and profile in one place.</Text>
            <Text style={styles.authHeroText}>Keep track of every semester and see where you stand at a glance.</Text>
            {['Semester-wise results and percentages', 'Daily attendance check-ins', 'A private profile on this device'].map(item => <View key={item} style={styles.authHeroPoint}><View style={styles.authHeroDot}><Text style={styles.authHeroDotText}>✓</Text></View><Text style={styles.authHeroPointText}>{item}</Text></View>)}
          </View>
          <Text style={styles.authHeroFoot}>CampusLog · Student edition</Text>
        </View> : null}
        <View style={[styles.authCard, wideAuth && styles.authCardWide]}>
          {!wideAuth ? <View style={styles.authBrand}><Image source={require('./assets/brand-mark.png')} style={styles.sidebarLogo} /><Text style={styles.sidebarBrandText}>CAMPUS<Text style={{ color: COLORS.teal }}>LOG</Text></Text></View> : null}
          <View style={styles.authTabs} accessibilityRole="tablist">
            {[['login', 'Sign in'], ['register', 'Create account']].map(([key, label]) => <TouchableOpacity key={key} style={[styles.authTab, mode === key && styles.authTabActive]} onPress={() => mode !== key && switchMode(key)} accessibilityRole="tab" accessibilityState={{ selected: mode === key }}><Text style={[styles.authTabText, mode === key && styles.authTabTextActive]}>{label}</Text></TouchableOpacity>)}
          </View>
          <Text style={styles.authTitle}>{isLogin ? 'Welcome back' : 'Create your account'}</Text>
          <Text style={styles.authSubtitle}>{isLogin ? 'Sign in to view your own profile, marks, and attendance.' : 'Create your account with an email address and password. Add your student details later in My Profile.'}</Text>
          <Field label="EMAIL ADDRESS" value={form.email} onChangeText={set('email')} placeholder="you@example.com" keyboardType="email-address" error={errors.email} autoCapitalize="none" />
          <View style={styles.fieldWrap}>
            <Text style={styles.fieldLabel}>PASSWORD</Text>
            <View style={[styles.authPasswordBox, errors.password && styles.fieldInputError]}>
              <TextInput value={password} onChangeText={text => { setPassword(text); setErrors(prev => ({ ...prev, password: undefined, form: undefined })); }} placeholder={isLogin ? 'Enter your password' : 'At least 8 characters'} placeholderTextColor="#A3AEAD" secureTextEntry={!showPassword} autoCapitalize="none" onSubmitEditing={submit} returnKeyType="go" accessibilityState={{ invalid: !!errors.password }} accessibilityHint={errors.password || undefined} style={styles.authPasswordInput} />
              <TouchableOpacity onPress={() => setShowPassword(v => !v)} style={styles.authPasswordToggle} accessibilityRole="button" accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}><Text style={styles.authPasswordToggleText}>{showPassword ? 'Hide' : 'Show'}</Text></TouchableOpacity>
            </View>
            {errors.password ? <Text style={styles.fieldError} accessibilityRole="alert">{errors.password}</Text> : null}
          </View>
          {oldProfile ? <Text style={styles.authMigrationNote}>An older local profile with this email was found. Creating this account will keep its saved marks.</Text> : null}
          {errors.form ? <Text style={styles.authError} accessibilityRole="alert">{errors.form}</Text> : null}
          <TouchableOpacity style={[styles.authSubmitButton, busy && { opacity: 0.65 }]} onPress={submit} disabled={busy} accessibilityRole="button"><Text style={styles.authSubmitText}>{busy ? 'Please wait...' : isLogin ? 'Sign in' : 'Create account'}</Text></TouchableOpacity>
          <View style={styles.authSwitchRow}><Text style={styles.authSwitchText}>{isLogin ? 'New to CampusLog?' : 'Already have an account?'}</Text><TouchableOpacity onPress={() => switchMode(isLogin ? 'register' : 'login')}><Text style={styles.authSwitchLink}>{isLogin ? 'Create account' : 'Sign in'}</Text></TouchableOpacity></View>
          <Text style={styles.authLocalNote}>Local prototype: accounts and records are stored on this device. Supabase authentication and sync are planned for the final phase.</Text>
        </View>
      </View>
    </ScrollView>
  </KeyboardAvoidingView>;
}

const NAV_ITEMS = [
  { id: 'dashboard', label: 'Dashboard', icon: '⌂' },
  { id: 'profile', label: 'My Profile', icon: '◉' },
  { id: 'timetable', label: 'Timetable', icon: '◷' },
  { id: 'attendance', label: 'Attendance', icon: '✓' },
  { id: 'results', label: 'Semester Results', icon: '▤' },
  { id: 'reports', label: 'Reports & Export', icon: '▧' },
  { id: 'backup', label: 'Backup & Restore', icon: '↻' },
  { id: 'cloud', label: 'Cloud Sync', icon: '☁', badge: 'LAST' },
];

function SideNavigation({ activeSection, onSelect, onLogout }) {
  return <View style={styles.sidebar}>
    <View style={styles.sidebarBrand}><Image source={require('./assets/brand-mark.png')} style={styles.sidebarLogo} /><Text style={styles.sidebarBrandText}>CAMPUS<Text style={{ color: COLORS.teal }}>LOG</Text></Text></View>
    <Text style={styles.navCaption}>WORKSPACE</Text>
    <View style={styles.navItems}>{NAV_ITEMS.map(item => <NavigationItem key={item.id} item={item} active={activeSection === item.id} onPress={() => onSelect(item.id)} />)}</View>
    <View style={styles.sidebarFooter}><Text style={styles.sidebarFooterTitle}>LOCAL ACCOUNT</Text><Text style={styles.sidebarFooterText}>Only the signed-in student's records are shown.</Text><TouchableOpacity style={styles.signOutButton} onPress={onLogout}><Text style={styles.signOutText}>Sign out</Text></TouchableOpacity></View>
  </View>;
}

function CompactNavigation({ activeSection, onSelect, onLogout }) {
  return <View style={styles.compactHeader}>
    <View style={styles.compactBrandRow}><Image source={require('./assets/brand-mark.png')} style={styles.sidebarLogo} /><Text style={styles.sidebarBrandText}>CAMPUS<Text style={{ color: COLORS.teal }}>LOG</Text></Text><View style={styles.compactOnline}><View style={styles.onlineDot} /><Text style={styles.compactOnlineText}>LOCAL</Text></View><TouchableOpacity style={styles.compactSignOut} onPress={onLogout}><Text style={styles.signOutText}>Sign out</Text></TouchableOpacity></View>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.compactNavItems}>{NAV_ITEMS.map(item => <NavigationItem key={item.id} item={item} active={activeSection === item.id} onPress={() => onSelect(item.id)} compact />)}</ScrollView>
  </View>;
}

function NavigationItem({ item, active, onPress, compact }) {
  return <TouchableOpacity onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: active }} style={[compact ? styles.compactNavItem : styles.navItem, active && (compact ? styles.compactNavItemActive : styles.navItemActive)]}>
    <Text style={[compact ? styles.compactNavIcon : styles.navIcon, active && styles.navIconActive]}>{item.icon}</Text>
    <Text numberOfLines={1} style={[compact ? styles.compactNavLabel : styles.navLabel, active && styles.navLabelActive]}>{item.label}</Text>
    {item.badge ? <Text style={compact ? styles.compactNavBadge : styles.navBadge}>{item.badge}</Text> : null}
  </TouchableOpacity>;
}

function SectionHeader({ eyebrow, title, subtitle }) {
  return <View style={styles.pageHeader}><Text style={styles.eyebrow}>{eyebrow}</Text><Text style={styles.heading}>{title}</Text>{subtitle ? <Text style={styles.subheading}>{subtitle}</Text> : null}</View>;
}

function DashboardSection({ student, subjectCount, marks, maxMarks, percentage, timetable = [], onOpenTimetable }) {
  const semestersWithMarks = (student?.semesters || []).filter(item => item.subjects?.length).length;
  return <ScrollView contentContainerStyle={styles.page}>
    <SectionHeader eyebrow="YOUR CAMPUSLOG" title={`Welcome, ${student?.name?.split(' ')[0] || 'Student'}`} subtitle="Your profile, academic progress, and attendance in one place." />
    <View style={styles.dashboardStats}>
      <View style={styles.dashboardStatCard}><Text style={styles.dashboardStatLabel}>YOUR SUBJECTS</Text><Text style={styles.dashboardStatValue}>{subjectCount}</Text><Text style={styles.dashboardStatNote}>Across your semesters</Text></View>
      <View style={[styles.dashboardStatCard, styles.dashboardStatCardTeal]}><Text style={[styles.dashboardStatLabel, { color: COLORS.teal }]}>YOUR OVERALL</Text><Text style={[styles.dashboardStatValue, { color: COLORS.teal }]}>{subjectCount ? `${percentage}%` : '—'}</Text><Text style={styles.dashboardStatNote}>Based on your marks</Text></View>
      <View style={styles.dashboardStatCard}><Text style={styles.dashboardStatLabel}>MARKS RECORDED</Text><Text style={styles.dashboardStatValue}>{marks} / {maxMarks}</Text><Text style={styles.dashboardStatNote}>{semestersWithMarks} semesters with marks</Text></View>
    </View>
    <TodayClassesCard periods={timetable} onOpen={onOpenTimetable} />
    <View style={styles.dashboardInfo}><View style={styles.dashboardInfoIcon}><Text style={styles.dashboardInfoIconText}>i</Text></View><View style={{ flex: 1 }}><Text style={styles.dashboardInfoTitle}>Your personal workspace</Text><Text style={styles.dashboardInfoText}>This account shows only your profile, marks, and attendance. Use My Profile to update your details and Semester Results to manage subject marks.</Text></View></View>
  </ScrollView>;
}

function AttendanceSection({ entries, onMarkToday }) {
  return <ScrollView contentContainerStyle={styles.page}>
    <SectionHeader eyebrow="PERSONAL DAILY RECORD" title="Attendance" subtitle="Your daily attendance check-ins on this device." />
    <DailyAttendanceCard entries={entries} onMarkToday={onMarkToday} />
  </ScrollView>;
}

function ResultsSection({ student }) {
  const semesters = student?.semesters || emptySemesters();
  const semestersWithMarks = semesters.filter(item => item.subjects?.length);
  return <ScrollView contentContainerStyle={styles.page}>
    <SectionHeader eyebrow="YOUR ACADEMIC PROGRESS" title="Semester results" subtitle="Review your marks and percentage for each semester." />
    <View style={styles.sectionTitle}><Text style={styles.sectionHeading}>Your semesters</Text><Text style={styles.count}>{semestersWithMarks.length} with marks</Text></View>
    {semesters.map(item => {
      const subjects = item.subjects || [];
      const sum = totals(subjects);
      return <View key={item.semester} style={styles.semesterCard}><View style={styles.semesterNumber}><Text style={styles.semesterNumberText}>{String(item.semester).padStart(2, '0')}</Text></View><View style={styles.semesterInfo}><Text style={styles.semesterTitle}>Semester {item.semester}</Text><Text style={styles.semesterSub}>{subjects.length ? `${subjects.length} subjects  ·  ${sum.mark} / ${sum.max} marks` : 'No marks added yet. Add them from My Profile.'}</Text></View><View style={styles.semesterPercentWrap}>{subjects.length ? <Text style={styles.semesterPercent}>{pct(subjects)}%</Text> : <Text style={styles.semesterAdd}>—</Text>}</View></View>;
    })}
  </ScrollView>;
}

function PeriodRow({ period, status, onPress }) {
  const badge = status === 'now' ? 'NOW' : status === 'next' ? 'NEXT' : null;
  const meta = [period.room && `Room ${period.room}`, period.teacher].filter(Boolean).join('  ·  ');
  return <TouchableOpacity style={[styles.periodRow, status === 'now' && styles.periodRowNow, status === 'done' && styles.periodRowDone]} onPress={onPress} activeOpacity={0.8} accessibilityRole="button" accessibilityLabel={`${period.subject}, ${displayTime(period.start)} to ${displayTime(period.end)}${badge ? `, ${badge.toLowerCase()}` : ''}. Tap to edit.`}>
    <View style={styles.periodTime}><Text style={styles.periodTimeStart}>{displayTime(period.start)}</Text><Text style={styles.periodTimeEnd}>{displayTime(period.end)}</Text></View>
    <View style={[styles.periodBar, status === 'now' && { backgroundColor: COLORS.teal }, status === 'next' && { backgroundColor: COLORS.orange }]} />
    <View style={{ flex: 1 }}>
      <Text style={styles.periodSubject} numberOfLines={1}>{period.subject}</Text>
      {meta ? <Text style={styles.periodMeta} numberOfLines={1}>{meta}</Text> : null}
    </View>
    {badge ? <Text style={[styles.periodBadge, status === 'next' && styles.periodBadgeNext]}>{badge}</Text> : <Text style={styles.chevron}>›</Text>}
  </TouchableOpacity>;
}

function TimetableSection({ periods, onAdd, onEdit, onCopyDay, onRestoreDay }) {
  const now = useMinuteClock();
  const today = todayDayKey(now);
  const [day, setDay] = useState(today || 'Mon');
  const [copyOpen, setCopyOpen] = useState(false);
  const [lastCopy, setLastCopy] = useState(null);
  const dayPeriods = periodsForDay(periods, day);
  const statuses = day === today ? periodStatuses(dayPeriods, now) : {};
  const selectDay = key => { setDay(key); setCopyOpen(false); };
  const copyTo = target => {
    const replaced = onCopyDay(day, target);
    setLastCopy({ from: day, to: target, replaced });
    setCopyOpen(false);
  };
  const undoCopy = () => { onRestoreDay(lastCopy.to, lastCopy.replaced); setLastCopy(null); };
  return <ScrollView contentContainerStyle={styles.page}>
    <SectionHeader eyebrow="YOUR WEEKLY SCHEDULE" title="Timetable" subtitle="Add your classes for each day. Today's current and next class are highlighted." />
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.dayTabs}>
      {DAYS.map(d => { const count = periods.filter(p => p.day === d.key).length; const active = d.key === day; return <TouchableOpacity key={d.key} style={[styles.dayTab, active && styles.dayTabActive]} onPress={() => selectDay(d.key)} accessibilityRole="tab" accessibilityState={{ selected: active }}>
        <Text style={[styles.dayTabText, active && styles.dayTabTextActive]}>{d.key}</Text>
        <Text style={[styles.dayTabCount, active && { color: COLORS.teal }]}>{d.key === today ? 'Today' : `${count} ${count === 1 ? 'class' : 'classes'}`}</Text>
      </TouchableOpacity>; })}
    </ScrollView>

    <View style={styles.sectionTitle}><Text style={styles.sectionHeading}>{dayLabel(day)}{day === today ? ' · Today' : ''}</Text><Text style={styles.count}>{dayPeriods.length} {dayPeriods.length === 1 ? 'class' : 'classes'}</Text></View>

    {lastCopy ? <View style={styles.timetableNotice}><Text style={styles.timetableNoticeText}>Copied {dayLabel(lastCopy.from)} to {dayLabel(lastCopy.to)}{lastCopy.replaced.length ? ` (replaced ${lastCopy.replaced.length})` : ''}.</Text><TouchableOpacity onPress={undoCopy} accessibilityRole="button"><Text style={styles.timetableNoticeAction}>Undo</Text></TouchableOpacity></View> : null}

    {dayPeriods.length ? dayPeriods.map(p => <PeriodRow key={p.id} period={p} status={statuses[p.id]} onPress={() => onEdit(p)} />) : <View style={styles.empty}><Text style={styles.emptyTitle}>No classes on {dayLabel(day)}</Text><Text style={styles.emptyText}>Tap “Add class” to add your first period for this day.</Text></View>}

    <View style={styles.timetableActions}>
      <TouchableOpacity style={styles.reportPrimaryButton} onPress={() => onAdd(day)} accessibilityRole="button"><Text style={styles.reportPrimaryText}>＋  Add class</Text></TouchableOpacity>
      {dayPeriods.length ? <TouchableOpacity style={styles.reportSecondaryButton} onPress={() => setCopyOpen(v => !v)} accessibilityRole="button" accessibilityState={{ expanded: copyOpen }}><Text style={styles.reportSecondaryText}>Copy this day to…</Text></TouchableOpacity> : null}
    </View>
    {copyOpen ? <View style={styles.copyPanel}>
      <Text style={styles.copyPanelText}>Pick a day. Its existing classes will be replaced with {dayLabel(day)}'s classes. You can undo this.</Text>
      <View style={styles.copyChips}>{DAYS.filter(d => d.key !== day).map(d => { const existing = periods.filter(p => p.day === d.key).length; return <TouchableOpacity key={d.key} style={styles.copyChip} onPress={() => copyTo(d.key)} accessibilityRole="button"><Text style={styles.copyChipText}>{d.label}{existing ? ` (replaces ${existing})` : ''}</Text></TouchableOpacity>; })}</View>
    </View> : null}
    {!today ? <Text style={styles.footer}>IT'S SUNDAY · NO CLASSES SCHEDULED TODAY</Text> : null}
  </ScrollView>;
}

function TodayClassesCard({ periods, onOpen }) {
  const now = useMinuteClock();
  const today = todayDayKey(now);
  const todays = today ? periodsForDay(periods, today) : [];
  const statuses = periodStatuses(todays, now);
  const visible = todays.filter(p => statuses[p.id] !== 'done').slice(0, 4);
  return <View style={styles.todayCard}>
    <View style={styles.todayHead}><View><Text style={styles.todayTitle}>Today's classes</Text><Text style={styles.todaySub}>{today ? `${dayLabel(today)} · ${todays.length} ${todays.length === 1 ? 'class' : 'classes'}` : 'Sunday · no classes'}</Text></View><TouchableOpacity onPress={onOpen} accessibilityRole="button"><Text style={styles.todayLink}>Open timetable ›</Text></TouchableOpacity></View>
    {!periods.length ? <Text style={styles.todayEmpty}>You haven't added a timetable yet. Open Timetable to add your classes.</Text>
      : !todays.length ? <Text style={styles.todayEmpty}>No classes scheduled for today.</Text>
      : !visible.length ? <Text style={styles.todayEmpty}>All of today's classes are over. 🎉</Text>
      : visible.map(p => <PeriodRow key={p.id} period={p} status={statuses[p.id]} onPress={onOpen} />)}
  </View>;
}

const csvCell = value => { const text = String(value ?? ''); return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text; };
const csvRow = cells => cells.map(csvCell).join(',');

function buildReportData(student, entries = [], timetable = []) {
  const semesters = (student?.semesters || emptySemesters()).map(item => {
    const subjects = item.subjects || [];
    const sum = totals(subjects);
    return { semester: item.semester, subjects, mark: sum.mark, max: sum.max, percent: subjects.length ? pct(subjects) : null };
  });
  const subjects = semesters.flatMap(s => s.subjects.map(sub => ({ ...sub, semester: s.semester, percent: Number(sub.max) ? Math.round(Number(sub.mark) / Number(sub.max) * 100) : 0 })));
  const overallTotal = totals(subjects);
  const ranked = [...subjects].sort((a, b) => b.percent - a.percent);
  const present = entries.filter(e => e.status === 'Present').length;
  const absent = entries.filter(e => e.status === 'Absent').length;
  const recorded = present + absent;
  return {
    semesters, subjects, overallTotal,
    timetable: DAYS.flatMap(d => periodsForDay(timetable, d.key)),
    overall: subjects.length ? pct(subjects) : null,
    best: ranked[0] || null,
    weakest: ranked.length > 1 ? ranked[ranked.length - 1] : null,
    attendance: { present, absent, recorded, rate: recorded ? Math.round(present / recorded * 100) : null, recent: [...entries].sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 5), all: [...entries].sort((a, b) => String(a.date).localeCompare(String(b.date))) },
  };
}

function buildTextReport(student, data) {
  const lines = [
    'CAMPUSLOG STUDENT REPORT',
    `Generated: ${localDateKey()}`,
    '',
    `Name: ${student?.name || '-'}`,
    `Register no.: ${student?.registerNo || '-'}`,
    `Department: ${student?.department || '-'}`,
    `Class / Section: ${student?.className || '-'}`,
    `Year of study: ${student?.year || '-'}`,
    '',
    `Overall: ${data.overall === null ? 'No marks yet' : `${data.overall}% (${data.overallTotal.mark} / ${data.overallTotal.max})`}`,
    `Attendance: ${data.attendance.rate === null ? 'No records yet' : `${data.attendance.rate}% (${data.attendance.present} present, ${data.attendance.absent} absent)`}`,
    '',
  ];
  data.semesters.filter(s => s.subjects.length).forEach(s => {
    lines.push(`Semester ${s.semester}: ${s.percent}% (${s.mark} / ${s.max})`);
    s.subjects.forEach(sub => lines.push(`  - ${sub.name}: ${sub.mark} / ${sub.max}`));
  });
  if (data.timetable.length) {
    lines.push('', 'WEEKLY TIMETABLE');
    DAYS.forEach(d => {
      const dayPeriods = data.timetable.filter(p => p.day === d.key);
      if (!dayPeriods.length) return;
      lines.push(`${d.label}:`);
      dayPeriods.forEach(p => lines.push(`  ${p.start}-${p.end}  ${p.subject}${p.room ? ` (Room ${p.room})` : ''}${p.teacher ? ` - ${p.teacher}` : ''}`));
    });
  }
  return lines.join('\n');
}

function buildCsvReport(student, data) {
  const rows = [
    csvRow(['Name', student?.name || '']), csvRow(['Register no.', student?.registerNo || '']), csvRow(['Department', student?.department || '']), csvRow(['Generated', localDateKey()]), '',
    csvRow(['Semester', 'Subject', 'Mark', 'Max', 'Percent']),
    ...data.subjects.map(sub => csvRow([sub.semester, sub.name, sub.mark, sub.max, sub.percent])),
    '', csvRow(['Semester', 'Total mark', 'Total max', 'Percent']),
    ...data.semesters.filter(s => s.subjects.length).map(s => csvRow([s.semester, s.mark, s.max, s.percent])),
    csvRow(['Overall', data.overallTotal.mark, data.overallTotal.max, data.overall ?? '']),
    '', csvRow(['Date', 'Subject', 'Status']),
    ...data.attendance.all.map(e => csvRow([e.date, e.subject, e.status])),
    '', csvRow(['Day', 'Start', 'End', 'Subject', 'Room', 'Teacher']),
    ...data.timetable.map(p => csvRow([dayLabel(p.day), p.start, p.end, p.subject, p.room, p.teacher])),
  ];
  return rows.join('\n');
}

function ReportsSection({ student, entries, timetable = [] }) {
  const data = buildReportData(student, entries, timetable);
  const [notice, setNotice] = useState('');
  const fileBase = `campuslog-${String(student?.registerNo || student?.name || 'report').replace(/[^\w-]+/g, '_')}`;
  const downloadOnWeb = (content, filename, type) => {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = filename;
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const exportReport = async kind => {
    const content = kind === 'csv' ? buildCsvReport(student, data) : buildTextReport(student, data);
    try {
      if (Platform.OS === 'web') {
        downloadOnWeb(content, `${fileBase}.${kind === 'csv' ? 'csv' : 'txt'}`, kind === 'csv' ? 'text/csv;charset=utf-8' : 'text/plain;charset=utf-8');
        setNotice(kind === 'csv' ? 'CSV file downloaded.' : 'Text report downloaded.');
      } else {
        const result = await Share.share({ title: 'CampusLog report', message: content });
        if (result.action === Share.sharedAction) setNotice('Report shared.');
      }
    } catch {
      setNotice('Could not export the report. Please try again.');
    }
  };
  const hasMarks = data.subjects.length > 0;
  const stat = (label, value, note, teal) => <View style={[styles.reportStat, teal && styles.reportStatTeal]}><Text style={[styles.reportStatLabel, teal && { color: COLORS.teal }]}>{label}</Text><Text style={[styles.reportStatValue, teal && { color: COLORS.teal }]}>{value}</Text><Text style={styles.reportStatNote}>{note}</Text></View>;
  return <ScrollView contentContainerStyle={styles.page}>
    <SectionHeader eyebrow="YOUR ACADEMIC REPORTS" title="Reports & export" subtitle="A summary of your marks and attendance that you can download or share." />

    <View style={styles.reportExportCard}>
      <View style={{ flex: 1, minWidth: 200 }}><Text style={styles.reportExportTitle}>Export your report</Text><Text style={styles.reportExportText}>{Platform.OS === 'web' ? 'Download a readable summary or a CSV file you can open in Excel or Google Sheets.' : 'Share a readable summary or CSV data through any app on your phone.'}</Text></View>
      <View style={styles.reportExportButtons}>
        <TouchableOpacity style={styles.reportPrimaryButton} onPress={() => exportReport('text')} accessibilityRole="button"><Text style={styles.reportPrimaryText}>{Platform.OS === 'web' ? '↓  Summary (.txt)' : 'Share summary'}</Text></TouchableOpacity>
        <TouchableOpacity style={styles.reportSecondaryButton} onPress={() => exportReport('csv')} accessibilityRole="button"><Text style={styles.reportSecondaryText}>{Platform.OS === 'web' ? '↓  Data (.csv)' : 'Share CSV'}</Text></TouchableOpacity>
      </View>
    </View>
    {notice ? <Text style={styles.reportNotice} accessibilityRole="alert">{notice}</Text> : null}

    <View style={styles.reportStats}>
      {stat('OVERALL', hasMarks ? `${data.overall}%` : '—', hasMarks ? `${data.overallTotal.mark} / ${data.overallTotal.max} marks` : 'No marks added yet', true)}
      {stat('ATTENDANCE', data.attendance.rate === null ? '—' : `${data.attendance.rate}%`, data.attendance.recorded ? `${data.attendance.present} of ${data.attendance.recorded} days present` : 'No check-ins yet')}
      {stat('SUBJECTS', String(data.subjects.length), `${data.semesters.filter(s => s.subjects.length).length} semesters with marks`)}
    </View>

    {hasMarks && data.best ? <View style={styles.reportHighlights}>
      <View style={[styles.reportHighlight, { borderLeftColor: COLORS.teal }]}><Text style={styles.reportHighlightLabel}>Strongest subject</Text><Text style={styles.reportHighlightValue} numberOfLines={1}>{data.best.name}</Text><Text style={styles.reportHighlightNote}>{data.best.percent}% · Semester {data.best.semester}</Text></View>
      {data.weakest ? <View style={[styles.reportHighlight, { borderLeftColor: COLORS.orange }]}><Text style={styles.reportHighlightLabel}>Needs attention</Text><Text style={styles.reportHighlightValue} numberOfLines={1}>{data.weakest.name}</Text><Text style={styles.reportHighlightNote}>{data.weakest.percent}% · Semester {data.weakest.semester}</Text></View> : null}
    </View> : null}

    <View style={styles.sectionTitle}><Text style={styles.sectionHeading}>Semester breakdown</Text><Text style={styles.count}>{data.semesters.filter(s => s.subjects.length).length} of {data.semesters.length}</Text></View>
    {hasMarks ? data.semesters.filter(s => s.subjects.length).map(s => <View key={s.semester} style={styles.reportSemester}>
      <View style={styles.reportSemesterHead}><Text style={styles.reportSemesterTitle}>Semester {s.semester}</Text><Text style={styles.reportSemesterPercent}>{s.percent}%</Text></View>
      <View style={styles.reportBarTrack}><View style={[styles.reportBarFill, { width: `${Math.min(100, s.percent)}%` }]} /></View>
      {s.subjects.map((sub, i) => <View key={`${sub.name}-${i}`} style={styles.reportSubjectRow}><Text style={styles.reportSubjectName} numberOfLines={1}>{sub.name}</Text><Text style={styles.reportSubjectMark}>{sub.mark} / {sub.max}</Text></View>)}
      <View style={[styles.reportSubjectRow, styles.reportTotalRow]}><Text style={styles.reportTotalText}>Total</Text><Text style={styles.reportTotalText}>{s.mark} / {s.max}</Text></View>
    </View>) : <View style={styles.empty}><Text style={styles.emptyTitle}>No marks to report yet</Text><Text style={styles.emptyText}>Add subject marks from My Profile to see them here.</Text></View>}

    <View style={styles.sectionTitle}><Text style={styles.sectionHeading}>Attendance summary</Text><Text style={styles.count}>{data.attendance.recorded} days</Text></View>
    {data.attendance.recorded ? <View style={styles.reportSemester}>
      <View style={styles.reportAttendRow}>
        <View style={styles.reportAttendBox}><Text style={[styles.reportAttendValue, { color: COLORS.teal }]}>{data.attendance.present}</Text><Text style={styles.reportAttendLabel}>Present</Text></View>
        <View style={styles.reportAttendBox}><Text style={[styles.reportAttendValue, { color: '#B44F49' }]}>{data.attendance.absent}</Text><Text style={styles.reportAttendLabel}>Absent</Text></View>
        <View style={styles.reportAttendBox}><Text style={styles.reportAttendValue}>{data.attendance.rate}%</Text><Text style={styles.reportAttendLabel}>Rate</Text></View>
      </View>
      <Text style={styles.reportRecentTitle}>Recent check-ins</Text>
      {data.attendance.recent.map(e => <View key={e.id || e.date} style={styles.reportSubjectRow}><Text style={styles.reportSubjectName} numberOfLines={1}>{e.date} · {e.subject}</Text><Text style={[styles.reportSubjectMark, { color: e.status === 'Present' ? COLORS.teal : '#B44F49' }]}>{e.status}</Text></View>)}
    </View> : <View style={styles.empty}><Text style={styles.emptyTitle}>No attendance yet</Text><Text style={styles.emptyText}>Your daily check-ins will be summarised here.</Text></View>}
  </ScrollView>;
}

const LAST_BACKUP_KEY = 'campus-last-backup-v1';
const PROFILE_TEXT_FIELDS = ['name', 'registerNo', 'department', 'className', 'admissionYear', 'year', 'phone'];

// Checks a backup file and keeps only well-formed data, so a damaged or edited file can't break the app.
function parseBackup(text) {
  let raw;
  try { raw = JSON.parse(text); } catch { return { error: 'This is not a valid backup file. Choose the .json file CampusLog created.' }; }
  if (!raw || raw.app !== 'campuslog' || !raw.student || typeof raw.student !== 'object') return { error: 'This file is not a CampusLog backup.' };
  if (Number(raw.version) > 1) return { error: 'This backup was made by a newer version of CampusLog.' };
  const student = {};
  PROFILE_TEXT_FIELDS.forEach(key => { student[key] = String(raw.student[key] ?? '').trim(); });
  student.photoUri = typeof raw.student.photoUri === 'string' && raw.student.photoUri.startsWith('data:image/') ? raw.student.photoUri : '';
  const semesters = emptySemesters();
  (Array.isArray(raw.student.semesters) ? raw.student.semesters : []).forEach(s => {
    const index = Number(s?.semester) - 1;
    if (!semesters[index]) return;
    semesters[index].subjects = (Array.isArray(s.subjects) ? s.subjects : [])
      .map(sub => ({ name: String(sub?.name ?? '').trim(), mark: Number(sub?.mark), max: Number(sub?.max) }))
      .filter(sub => sub.name && Number.isFinite(sub.mark) && Number.isFinite(sub.max) && sub.max > 0 && sub.mark >= 0 && sub.mark <= sub.max);
  });
  student.semesters = semesters;
  const entries = (Array.isArray(raw.attendance?.entries) ? raw.attendance.entries : [])
    .filter(e => /^\d{4}-\d{2}-\d{2}$/.test(String(e?.date)) && (e.status === 'Present' || e.status === 'Absent'))
    .map(e => ({ id: String(e.id || `${e.date}-restored`), date: e.date, subject: String(e.subject || 'Daily attendance'), status: e.status }));
  const periods = (Array.isArray(raw.timetable?.periods) ? raw.timetable.periods : [])
    .filter(p => DAYS.some(d => d.key === p?.day) && isValidTime(p.start) && isValidTime(p.end) && toMinutes(p.end) > toMinutes(p.start) && String(p.subject || '').trim())
    .map(p => ({ id: String(p.id || Crypto.randomUUID()), day: p.day, start: p.start, end: p.end, subject: String(p.subject).trim(), room: String(p.room || '').trim(), teacher: String(p.teacher || '').trim() }));
  const promptedDate = /^\d{4}-\d{2}-\d{2}$/.test(String(raw.attendance?.promptedDate)) ? raw.attendance.promptedDate : null;
  return { backup: { exportedAt: raw.exportedAt, student, attendance: { entries, promptedDate }, timetable: { periods } } };
}

const backupSummary = backup => ({
  name: backup.student.name || 'No name',
  subjects: (backup.student.semesters || []).reduce((n, s) => n + (s.subjects?.length || 0), 0),
  attendance: backup.attendance.entries.length,
  periods: backup.timetable.periods.length,
});
const formatDateTime = iso => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? 'Unknown date' : `${localDateKey(d)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

function BackupSection({ student, makeBackup, applyBackup }) {
  const isWeb = Platform.OS === 'web';
  const [lastBackup, setLastBackup] = useState(null);
  const [notice, setNotice] = useState(null);
  const [pending, setPending] = useState(null);
  const [undo, setUndo] = useState(null);
  const [pasteOpen, setPasteOpen] = useState(!isWeb);
  const [pasteText, setPasteText] = useState('');
  const current = backupSummary(makeBackup());
  useEffect(() => { AsyncStorage.getItem(`${LAST_BACKUP_KEY}:${student.id}`).then(setLastBackup).catch(() => {}); }, [student.id]);

  const rememberBackup = () => { const at = new Date().toISOString(); setLastBackup(at); AsyncStorage.setItem(`${LAST_BACKUP_KEY}:${student.id}`, at).catch(() => {}); };
  const createBackup = async () => {
    const content = JSON.stringify(makeBackup(), null, 2);
    const filename = `campuslog-backup-${String(student.registerNo || student.name || 'student').replace(/[^\w-]+/g, '_')}-${localDateKey()}.json`;
    try {
      if (isWeb) {
        const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
        const link = document.createElement('a');
        link.href = url; link.download = filename;
        document.body.appendChild(link); link.click(); link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        rememberBackup();
        setNotice({ tone: 'ok', text: `Backup saved as ${filename}. Keep it somewhere safe.` });
      } else {
        const result = await Share.share({ title: filename, message: content });
        if (result.action === Share.sharedAction) { rememberBackup(); setNotice({ tone: 'ok', text: 'Backup shared. Save it to Drive, email or notes so you can restore it later.' }); }
      }
    } catch {
      setNotice({ tone: 'error', text: 'Could not create the backup. Please try again.' });
    }
  };
  const loadBackupText = text => {
    const result = parseBackup(text);
    if (result.error) { setPending(null); setNotice({ tone: 'error', text: result.error }); return; }
    setNotice(null); setPending(result.backup);
  };
  const chooseFile = () => {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = '.json,application/json';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      try { loadBackupText(await file.text()); } catch { setNotice({ tone: 'error', text: 'Could not read that file.' }); }
    };
    input.click();
  };
  const confirmRestore = () => {
    const previous = applyBackup(pending);
    setUndo(previous);
    setPending(null); setPasteText('');
    setNotice({ tone: 'ok', undoable: true, text: 'Backup restored. Your profile, marks, attendance and timetable have been replaced.' });
  };
  const undoRestore = () => {
    const result = parseBackup(JSON.stringify(undo));
    if (result.backup) applyBackup(result.backup);
    setUndo(null);
    setNotice({ tone: 'ok', text: 'Restore undone. Your previous data is back.' });
  };
  const summaryRow = (label, value) => <View style={styles.backupSummaryRow}><Text style={styles.backupSummaryLabel}>{label}</Text><Text style={styles.backupSummaryValue}>{value}</Text></View>;
  const incoming = pending ? backupSummary(pending) : null;

  return <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
    <SectionHeader eyebrow="YOUR LOCAL DATA" title="Backup & restore" subtitle="Your records live only on this device. Make a backup so you don't lose them if you clear the browser, reinstall, or switch phones." />

    {notice ? <View style={[styles.backupNotice, notice.tone === 'error' && styles.backupNoticeError]}>
      <Text style={[styles.backupNoticeText, notice.tone === 'error' && { color: '#B44F49' }]} accessibilityRole="alert">{notice.text}</Text>
      {undo && notice.undoable && !pending ? <TouchableOpacity onPress={undoRestore} accessibilityRole="button"><Text style={styles.timetableNoticeAction}>Undo</Text></TouchableOpacity> : null}
    </View> : null}

    <View style={styles.backupCard}>
      <View style={styles.backupCardHead}><View style={styles.backupIcon}><Text style={styles.backupIconText}>↓</Text></View><View style={{ flex: 1 }}><Text style={styles.backupTitle}>Create a backup</Text><Text style={styles.backupText}>{isWeb ? 'Downloads a .json file with your data.' : 'Shares your data as text. Save it to Drive, email or notes.'}</Text></View></View>
      <View style={styles.backupSummary}>
        {summaryRow('Profile', student.name || 'No name yet')}
        {summaryRow('Subject marks', current.subjects)}
        {summaryRow('Attendance days', current.attendance)}
        {summaryRow('Timetable classes', current.periods)}
      </View>
      <Text style={styles.backupMeta}>{lastBackup ? `Last backup: ${formatDateTime(lastBackup)}` : 'You haven\'t made a backup yet.'}</Text>
      <TouchableOpacity style={[styles.reportPrimaryButton, { alignSelf: 'flex-start' }]} onPress={createBackup} accessibilityRole="button"><Text style={styles.reportPrimaryText}>{isWeb ? '↓  Download backup' : 'Share backup'}</Text></TouchableOpacity>
      <Text style={styles.backupFine}>Your email and password are not included. A backup can only be restored after you sign in.</Text>
    </View>

    <View style={styles.backupCard}>
      <View style={styles.backupCardHead}><View style={[styles.backupIcon, { backgroundColor: '#FBF1E6' }]}><Text style={[styles.backupIconText, { color: COLORS.orange }]}>↑</Text></View><View style={{ flex: 1 }}><Text style={styles.backupTitle}>Restore from a backup</Text><Text style={styles.backupText}>Replaces your current profile details, marks, attendance and timetable with the backup's data.</Text></View></View>
      {!pending ? <>
        {isWeb ? <View style={styles.timetableActions}>
          <TouchableOpacity style={styles.reportSecondaryButton} onPress={chooseFile} accessibilityRole="button"><Text style={styles.reportSecondaryText}>Choose backup file…</Text></TouchableOpacity>
          <TouchableOpacity style={styles.backupLinkButton} onPress={() => setPasteOpen(v => !v)} accessibilityRole="button"><Text style={styles.backupLinkText}>{pasteOpen ? 'Hide paste box' : 'or paste backup text'}</Text></TouchableOpacity>
        </View> : null}
        {pasteOpen ? <View style={{ marginTop: 10 }}>
          <Text style={styles.fieldLabel}>BACKUP TEXT</Text>
          <TextInput value={pasteText} onChangeText={setPasteText} placeholder='Paste the backup text that starts with {"app": "campuslog" …' placeholderTextColor="#A3AEAD" multiline autoCapitalize="none" autoCorrect={false} style={styles.backupPaste} />
          <TouchableOpacity style={[styles.reportSecondaryButton, { alignSelf: 'flex-start', marginTop: 8 }, !pasteText.trim() && { opacity: 0.5 }]} onPress={() => loadBackupText(pasteText)} disabled={!pasteText.trim()} accessibilityRole="button"><Text style={styles.reportSecondaryText}>Check backup</Text></TouchableOpacity>
        </View> : null}
      </> : <View style={styles.backupPreview}>
        <Text style={styles.backupPreviewTitle}>Backup found · made {formatDateTime(pending.exportedAt)}</Text>
        <View style={styles.backupCompareHead}><Text style={[styles.backupSummaryLabel, { flex: 1 }]} /><Text style={styles.backupCompareCol}>Now</Text><Text style={styles.backupCompareCol}>Backup</Text></View>
        {[['Name', student.name || '—', incoming.name], ['Subject marks', current.subjects, incoming.subjects], ['Attendance days', current.attendance, incoming.attendance], ['Timetable classes', current.periods, incoming.periods]].map(([label, now, next]) => <View key={label} style={styles.backupSummaryRow}><Text style={[styles.backupSummaryLabel, { flex: 1 }]}>{label}</Text><Text style={styles.backupCompareCol} numberOfLines={1}>{now}</Text><Text style={[styles.backupCompareCol, { color: COLORS.ink, fontWeight: '700' }]} numberOfLines={1}>{next}</Text></View>)}
        <Text style={styles.backupWarning}>Your current data will be replaced. You can undo this right after restoring.</Text>
        <View style={styles.timetableActions}>
          <TouchableOpacity style={styles.backupRestoreButton} onPress={confirmRestore} accessibilityRole="button"><Text style={styles.reportPrimaryText}>Restore this backup</Text></TouchableOpacity>
          <TouchableOpacity style={styles.backupLinkButton} onPress={() => setPending(null)} accessibilityRole="button"><Text style={styles.backupLinkText}>Cancel</Text></TouchableOpacity>
        </View>
      </View>}
    </View>
  </ScrollView>;
}

function FeaturePlaceholder({ eyebrow, title, text }) {
  return <ScrollView contentContainerStyle={styles.page}>
    <SectionHeader eyebrow={eyebrow} title={title} subtitle={text} />
    <View style={styles.plannedCard}><View style={styles.plannedIcon}><Text style={styles.plannedIconText}>↗</Text></View><View style={{ flex: 1 }}><Text style={styles.plannedTitle}>Planned section</Text><Text style={styles.plannedText}>This section is reserved in the menu. We can add its feature here in a later project phase.</Text></View></View>
  </ScrollView>;
}

function displayDate(date) {
  const parsed = new Date(`${date}T00:00:00`);
  return Number.isNaN(parsed.getTime()) ? date : parsed.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
}

function DailyAttendanceCard({ entries, onMarkToday }) {
  const today = localDateKey();
  const todayEntry = entries.find(entry => entry.date === today);
  const presentCount = entries.filter(entry => entry.status === 'Present').length;
  const percentage = entries.length ? Math.round(presentCount / entries.length * 100) : 0;
  return <View style={styles.attendancePanel}>
    <View style={styles.attendancePanelHead}><View><Text style={styles.attendanceKicker}>MY ATTENDANCE</Text><Text style={styles.attendanceTitle}>Daily check-in</Text></View><TouchableOpacity style={styles.attendanceMarkButton} onPress={onMarkToday}><Text style={styles.attendanceMarkButtonText}>{todayEntry ? 'Update today' : 'Mark today'}</Text></TouchableOpacity></View>
    <View style={styles.attendanceStats}><View style={styles.attendanceStat}><Text style={styles.attendanceStatLabel}>TODAY</Text><Text style={styles.attendanceStatValue}>{todayEntry?.status || 'Not marked'}</Text><Text style={styles.attendanceStatSub}>{todayEntry?.subject || displayDate(today)}</Text></View><View style={styles.attendanceDivider} /><View style={styles.attendanceStat}><Text style={styles.attendanceStatLabel}>RECORDS</Text><Text style={styles.attendanceStatValue}>{entries.length}</Text><Text style={styles.attendanceStatSub}>{entries.length ? `${percentage}% present` : 'No history yet'}</Text></View></View>
    {entries.length ? <View style={styles.attendanceHistory}>{entries.slice(0, 3).map(entry => <View key={entry.id || `${entry.date}-${entry.subject}`} style={styles.attendanceHistoryRow}><View><Text style={styles.attendanceHistoryDate}>{displayDate(entry.date)}</Text><Text style={styles.attendanceHistorySubject}>{entry.subject}</Text></View><Text style={[styles.attendanceBadge, entry.status === 'Present' ? styles.attendancePresent : styles.attendanceAbsent]}>{entry.status}</Text></View>)}</View> : <Text style={styles.attendanceHint}>A short daily record of your attendance on this device.</Text>}
  </View>;
}

function DailyAttendancePrompt({ subject, onSubjectChange, subjectError, onPresent, onAbsent, onCancel }) {
  return <View style={styles.dailyPromptOverlay}><View style={styles.dailyPromptCard}>
    <Text style={styles.dailyPromptKicker}>DAILY ATTENDANCE</Text>
    <Text style={styles.dailyPromptTitle}>Mark today's attendance</Text>
    <Text style={styles.dailyPromptText}>{displayDate(localDateKey())}. Choose your status for today.</Text>
    <Text style={styles.dailyPromptLabel}>SUBJECT OR ACTIVITY</Text>
    <TextInput value={subject} onChangeText={onSubjectChange} placeholder="e.g. Data Structures" placeholderTextColor="#A3AEAD" style={[styles.fieldInput, subjectError && styles.fieldInputError]} accessibilityState={{ invalid: !!subjectError }} accessibilityHint={subjectError || undefined} />
    {subjectError ? <Text style={styles.fieldError} accessibilityRole="alert">{subjectError}</Text> : null}
    <View style={styles.dailyPromptActions}><TouchableOpacity style={styles.dailyPresentButton} onPress={onPresent}><Text style={styles.dailyPresentText}>Present</Text></TouchableOpacity><TouchableOpacity style={styles.dailyAbsentButton} onPress={onAbsent}><Text style={styles.dailyAbsentText}>Absent</Text></TouchableOpacity></View>
    <TouchableOpacity style={styles.dailyCancelButton} onPress={onCancel}><Text style={styles.dailyCancelText}>Cancel</Text></TouchableOpacity>
  </View></View>;
}

function Detail({ student, onBack, onEdit, onSemester, backLabel = '‹  Dashboard' }) {
  const all = allSubjects(student); const overall = pct(all); const overallTotal = totals(all);
  const name = String(student.name || '').trim();
  const initials = name.split(/\s+/).filter(Boolean).map(x => x[0]).slice(0, 2).join('').toUpperCase();
  const profileFields = [
    { key: 'department', label: 'Department', group: 'academic' },
    { key: 'year', label: 'Year of study', group: 'academic' },
    { key: 'className', label: 'Class / Section', group: 'academic' },
    { key: 'admissionYear', label: 'Admission year', group: 'academic' },
    { key: 'email', label: 'Email', group: 'contact' },
    { key: 'phone', label: 'Phone', group: 'contact' },
  ];
  const required = [{ key: 'name', label: 'Name' }, { key: 'registerNo', label: 'Register number' }, ...profileFields];
  const filled = required.filter(f => String(student[f.key] || '').trim());
  const missing = required.filter(f => !String(student[f.key] || '').trim());
  const completion = Math.round(filled.length / required.length * 100);
  return <ScrollView contentContainerStyle={styles.page}>
    <TouchableOpacity onPress={onBack} style={styles.back}><Text style={styles.backText}>{backLabel}</Text></TouchableOpacity>
    <View style={styles.profileCard}>
      <View style={styles.profileTop}>
        {usablePhoto(student.photoUri) ? <Image source={{ uri: student.photoUri }} style={styles.studentAvatarLarge} /> : <View style={styles.studentAvatarLarge}><Text style={styles.studentAvatarLargeText}>{initials || '?'}</Text></View>}
        <View style={styles.profileHeadText}>
          <Text style={[styles.profileName, !name && styles.profileNameEmpty]} numberOfLines={2}>{name || 'Add your name'}</Text>
          <Text style={styles.profileReg}>{student.registerNo ? `Reg. no. ${student.registerNo}` : 'Register number not added'}</Text>
        </View>
        <TouchableOpacity style={styles.editButton} onPress={onEdit} accessibilityRole="button" accessibilityLabel="Edit profile details"><Text style={styles.editText}>✎  Edit</Text></TouchableOpacity>
      </View>
      {missing.length ? <View style={styles.profileProgress}>
        <View style={styles.profileProgressHead}><Text style={styles.profileProgressTitle}>Profile {completion}% complete</Text><Text style={styles.profileProgressCount}>{filled.length} of {required.length} details</Text></View>
        <View style={styles.profileProgressTrack}><View style={[styles.profileProgressFill, { width: `${completion}%` }]} /></View>
        <Text style={styles.profileProgressHint}>Still missing: {missing.map(f => f.label.toLowerCase()).join(', ')}.</Text>
        <TouchableOpacity style={styles.profileProgressButton} onPress={onEdit} accessibilityRole="button"><Text style={styles.profileProgressButtonText}>Complete my profile</Text></TouchableOpacity>
      </View> : <View style={styles.profileDone}><Text style={styles.profileDoneText}>✓  Your profile is complete</Text></View>}
      <Text style={styles.profileGroupTitle}>Academic details</Text>
      <View style={styles.profileGrid}>{profileFields.filter(f => f.group === 'academic').map(f => <InfoTile key={f.key} label={f.label} value={student[f.key]} onPress={onEdit} />)}</View>
      <Text style={styles.profileGroupTitle}>Contact</Text>
      <View style={styles.profileGrid}>{profileFields.filter(f => f.group === 'contact').map(f => <InfoTile key={f.key} label={f.label} value={student[f.key]} onPress={onEdit} wide />)}</View>
    </View>
    <View style={styles.resultCard}><View><Text style={styles.resultLabel}>OVERALL PERCENTAGE</Text><Text style={styles.resultPercent}>{overall}<Text style={styles.percentSign}>%</Text></Text><Text style={styles.resultMarks}>{overallTotal.mark} / {overallTotal.max || 0} marks</Text></View><View style={styles.resultCircle}><Text style={styles.resultCircleIcon}>↗</Text></View></View>
    <View style={styles.sectionTitle}><Text style={styles.sectionHeading}>Semester results</Text><Text style={styles.count}>6 semesters</Text></View>
    {(student.semesters || emptySemesters()).map(item => { const t = totals(item.subjects); const has = item.subjects?.length; return <TouchableOpacity key={item.semester} style={styles.semesterCard} onPress={() => onSemester(item.semester)} activeOpacity={0.8}><View style={styles.semesterNumber}><Text style={styles.semesterNumberText}>{String(item.semester).padStart(2, '0')}</Text></View><View style={styles.semesterInfo}><Text style={styles.semesterTitle}>Semester {item.semester}</Text><Text style={styles.semesterSub}>{has ? `${item.subjects.length} subjects  ·  ${t.mark} / ${t.max} marks` : 'No marks added yet'}</Text></View><View style={styles.semesterPercentWrap}>{has ? <Text style={styles.semesterPercent}>{pct(item.subjects)}%</Text> : <Text style={styles.semesterAdd}>＋</Text>}</View><Text style={styles.chevron}>›</Text></TouchableOpacity>; })}
    <Text style={styles.footer}>TAP A SEMESTER TO ADD OR UPDATE MARKS</Text>
  </ScrollView>;
}
function InfoTile({ label, value, onPress, wide }) {
  const text = String(value || '').trim();
  return <TouchableOpacity style={[styles.infoTile, wide && styles.infoTileWide]} onPress={onPress} activeOpacity={0.75} accessibilityRole="button" accessibilityLabel={`${label}: ${text || 'not added'}. Tap to edit.`}>
    <Text style={styles.infoTileLabel}>{label}</Text>
    {text ? <Text style={styles.infoTileValue} numberOfLines={2}>{text}</Text> : <Text style={styles.infoTileEmpty}>＋ Add</Text>}
  </TouchableOpacity>;
}
function Meta({ label, value }) { return <View style={{ flex: 1 }}><Text style={styles.metaLabel}>{label}</Text><Text style={styles.metaValue}>{value}</Text></View>; }

function Sheet({ title, subtitle, onClose, children, onSave, saveLabel = 'Save details', showSave = true, scrollRef }) {
  return <KeyboardAvoidingView style={styles.overlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}><View style={styles.scrim} /><View style={styles.sheet}><View style={styles.sheetHandle} /><View style={styles.sheetHead}><View><Text style={styles.sheetTitle}>{title}</Text><Text style={styles.sheetSubtitle}>{subtitle}</Text></View><TouchableOpacity onPress={onClose} style={styles.close}><Text style={styles.closeText}>×</Text></TouchableOpacity></View><ScrollView ref={scrollRef} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.sheetBody}>{children}</ScrollView>{showSave && <TouchableOpacity style={styles.addButton} onPress={onSave}><Text style={styles.addText}>{saveLabel}</Text><Text style={styles.addArrow}>→</Text></TouchableOpacity>}</View></KeyboardAvoidingView>;
}
function Field({ label, value, onChangeText, placeholder, keyboardType, width, error, autoCapitalize, secureTextEntry }) { return <View style={[styles.fieldWrap, width && { width }]}><Text style={styles.fieldLabel}>{label}</Text><TextInput value={value} onChangeText={onChangeText} placeholder={placeholder} placeholderTextColor="#A3AEAD" keyboardType={keyboardType} autoCapitalize={autoCapitalize} secureTextEntry={secureTextEntry} accessibilityState={{ invalid: !!error }} accessibilityHint={error || undefined} style={[styles.fieldInput, error && styles.fieldInputError]} />{error ? <Text style={styles.fieldError} accessibilityRole="alert">{error}</Text> : null}</View>; }
// Draws the picked image onto a small canvas and returns a JPEG data URI that survives page reloads.
function shrinkImageForWeb(uri, size = 320) {
  return new Promise((resolve, reject) => {
    const img = new window.Image();
    img.onload = () => {
      const scale = Math.min(1, size / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL('image/jpeg', 0.82));
    };
    img.onerror = reject;
    img.src = uri;
  });
}
function StudentForm({ value, onClose, onSave }) {
  const [form, setForm] = useState({ name: value?.name || '', registerNo: value?.registerNo || '', department: value?.department || '', year: value?.year || '', className: value?.className || '', admissionYear: value?.admissionYear || '', email: value?.email || '', phone: value?.phone || '', photoUri: usablePhoto(value?.photoUri) ? value.photoUri : '', id: value?.id });
  const [errors, setErrors] = useState({});
  const set = key => text => { setForm(prev => ({ ...prev, [key]: text })); setErrors(prev => ({ ...prev, [key]: undefined })); };
  const save = () => { const result = onSave(form); if (result && typeof result === 'object') setErrors(result); };
  const choosePhoto = async () => {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.4, base64: Platform.OS !== 'web' });
      const asset = result.assets?.[0];
      if (result.canceled || !asset?.uri) return;
      // Temporary picker URIs (blob: on web, cache files on phones) disappear after a reload, so store the image itself.
      const photoUri = Platform.OS === 'web' ? await shrinkImageForWeb(asset.uri) : asset.base64 ? `data:${asset.mimeType || 'image/jpeg'};base64,${asset.base64}` : asset.uri;
      setForm(prev => ({ ...prev, photoUri }));
    } catch {
      Alert.alert('Photo unavailable', 'Gallery-la irundhu vera photo select pannunga.');
    }
  };
  return <Sheet title="Edit my profile" subtitle="Update your own student details." onClose={onClose} onSave={save}>
    <View style={styles.photoPickerRow}>
      {form.photoUri ? <Image source={{ uri: form.photoUri }} style={styles.photoPickerAvatar} /> : <View style={[styles.photoPickerAvatar, styles.photoPickerPlaceholder]}><Text style={styles.studentAvatarLargeText}>{form.name ? form.name.split(' ').map(x => x[0]).slice(0, 2).join('').toUpperCase() : '＋'}</Text></View>}
      <View style={styles.photoPickerInfo}><Text style={styles.fieldLabel}>PROFILE PHOTO</Text><TouchableOpacity style={styles.photoPickerButton} onPress={choosePhoto}><Text style={styles.photoPickerButtonText}>{form.photoUri ? 'Change photo' : 'Choose photo'}</Text></TouchableOpacity><Text style={styles.photoPickerHint}>Select an image from gallery</Text></View>
      {form.photoUri ? <TouchableOpacity onPress={() => setForm(prev => ({ ...prev, photoUri: '' }))}><Text style={styles.removePhoto}>Remove</Text></TouchableOpacity> : null}
    </View>
    <Field label="FULL NAME *" value={form.name} onChangeText={set('name')} placeholder="e.g. Ananya Kumar" error={errors.name} autoCapitalize="words" />
    <Field label="REGISTER NUMBER *" value={form.registerNo} onChangeText={set('registerNo')} placeholder="e.g. 23CS104" error={errors.registerNo} autoCapitalize="characters" />
    <Field label="EMAIL" value={form.email} onChangeText={set('email')} placeholder="name@example.com" keyboardType="email-address" error={errors.email} autoCapitalize="none" />
    <Field label="DEPARTMENT" value={form.department} onChangeText={set('department')} placeholder="e.g. Computer Science" error={errors.department} autoCapitalize="words" />
    <View style={styles.rowFields}><Field width="48%" label="CLASS / SECTION" value={form.className} onChangeText={set('className')} placeholder="e.g. III B.Sc. CS - A" error={errors.className} autoCapitalize="characters" /><Field width="48%" label="ADMISSION YEAR" value={form.admissionYear} onChangeText={text => set('admissionYear')(text.replace(/\D/g, '').slice(0, 4))} placeholder="e.g. 2024" keyboardType="number-pad" error={errors.admissionYear} /></View>
    <View style={styles.rowFields}><Field width="48%" label="YEAR OF STUDY" value={form.year} onChangeText={set('year')} placeholder="2nd Year" error={errors.year} autoCapitalize="words" /><Field width="48%" label="PHONE (OPTIONAL)" value={form.phone} onChangeText={set('phone')} placeholder="Phone number" keyboardType="phone-pad" error={errors.phone} /></View>
  </Sheet>;
}
function PeriodForm({ value, day, periods, onClose, onSave, onDelete }) {
  const editing = !!value?.id;
  const [form, setForm] = useState({ subject: value?.subject || '', start: value?.start || '', end: value?.end || '', room: value?.room || '', teacher: value?.teacher || '', day: value?.day || day || 'Mon' });
  const [errors, setErrors] = useState({});
  const set = key => text => { setForm(prev => ({ ...prev, [key]: text })); setErrors(prev => ({ ...prev, [key]: undefined, form: undefined })); };
  const setTime = key => text => set(key)(formatTimeInput(text));
  const save = () => {
    const cleaned = { ...form, subject: form.subject.trim(), room: form.room.trim(), teacher: form.teacher.trim() };
    const next = {};
    if (!cleaned.subject) next.subject = 'Enter the subject name.';
    if (!isValidTime(cleaned.start)) next.start = 'Use 24-hour time, e.g. 09:00.';
    if (!isValidTime(cleaned.end)) next.end = 'Use 24-hour time, e.g. 09:50.';
    if (!next.start && !next.end && toMinutes(cleaned.end) <= toMinutes(cleaned.start)) next.end = 'End time must be after the start time.';
    if (!next.start && !next.end) {
      const clash = periods.find(p => p.id !== value?.id && p.day === cleaned.day && toMinutes(cleaned.start) < toMinutes(p.end) && toMinutes(p.start) < toMinutes(cleaned.end));
      if (clash) next.form = `This overlaps with ${clash.subject} (${displayTime(clash.start)} – ${displayTime(clash.end)}) on ${dayLabel(cleaned.day)}.`;
    }
    if (Object.keys(next).length) { setErrors(next); return; }
    onSave({ ...cleaned, id: value?.id });
  };
  return <Sheet title={editing ? 'Edit class' : 'Add class'} subtitle={`${dayLabel(form.day)} · times in 24-hour format`} onClose={onClose} onSave={save} saveLabel={editing ? 'Save changes' : 'Add to timetable'}>
    <Text style={styles.fieldLabel}>DAY</Text>
    <View style={styles.periodDayChips}>{DAYS.map(d => <TouchableOpacity key={d.key} style={[styles.periodDayChip, form.day === d.key && styles.periodDayChipActive]} onPress={() => set('day')(d.key)} accessibilityRole="radio" accessibilityState={{ selected: form.day === d.key }}><Text style={[styles.periodDayChipText, form.day === d.key && styles.periodDayChipTextActive]}>{d.key}</Text></TouchableOpacity>)}</View>
    <Field label="SUBJECT *" value={form.subject} onChangeText={set('subject')} placeholder="e.g. Data Structures" error={errors.subject} autoCapitalize="words" />
    <View style={styles.rowFields}>
      <Field width="48%" label="START TIME *" value={form.start} onChangeText={setTime('start')} placeholder="09:00" keyboardType="number-pad" error={errors.start} />
      <Field width="48%" label="END TIME *" value={form.end} onChangeText={setTime('end')} placeholder="09:50" keyboardType="number-pad" error={errors.end} />
    </View>
    <View style={styles.rowFields}>
      <Field width="48%" label="ROOM (OPTIONAL)" value={form.room} onChangeText={set('room')} placeholder="e.g. B-204" error={errors.room} autoCapitalize="characters" />
      <Field width="48%" label="TEACHER (OPTIONAL)" value={form.teacher} onChangeText={set('teacher')} placeholder="e.g. Dr. Priya" error={errors.teacher} autoCapitalize="words" />
    </View>
    {errors.form ? <Text style={styles.authError} accessibilityRole="alert">{errors.form}</Text> : null}
    {editing ? <TouchableOpacity style={styles.periodDelete} onPress={() => onDelete(value.id)} accessibilityRole="button"><Text style={styles.periodDeleteText}>Delete this class</Text></TouchableOpacity> : null}
  </Sheet>;
}
function SemesterForm({ semester, subjects, onClose, onDraft, onSave }) {
  const scrollRef = useRef(null);
  const [rows, setRows] = useState(subjects.length ? subjects.map(s => ({ ...s, mark: String(s.mark), max: String(s.max) })) : [{ name: '', mark: '', max: '100' }]);
  const valid = rows.filter(r => r.name.trim() && r.mark !== '' && Number(r.max) > 0 && Number(r.mark) <= Number(r.max)).map(r => ({ name: r.name.trim(), mark: Number(r.mark), max: Number(r.max) }));
  useEffect(() => { onDraft(semester, valid); }, [rows, semester]);
  const update = (i, key, val) => setRows(prev => prev.map((r, index) => index === i ? { ...r, [key]: val } : r));
  const remove = i => setRows(prev => prev.filter((_, index) => index !== i));
  const sum = totals(valid);
  const save = () => { if (rows.some(r => r.mark !== '' && Number(r.mark) > Number(r.max))) return Alert.alert('Check the marks', 'Obtained mark maximum mark-ai vida adhigama irukka koodathu.'); onSave(valid); };
  const addSubject = () => { if (rows.some(r => r.mark !== '' && Number(r.mark) > Number(r.max))) return Alert.alert('Check the marks', 'Obtained mark maximum mark-ai vida adhigama irukka koodathu.'); onDraft(semester, valid); setRows(prev => [...prev, { name: '', mark: '', max: '100' }]); requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: true })); };
  return <Sheet title={`Semester ${semester}`} subtitle="Marks auto-save as you add subjects." onClose={save} onSave={save} saveLabel="Save details" scrollRef={scrollRef}>
    <View style={styles.tip}><Text style={styles.tipIcon}>i</Text><Text style={styles.tipText}>Both 50-mark and 100-mark subjects are supported. Percentage is calculated automatically.</Text></View>
    {rows.map((row, i) => <View key={i} style={styles.subjectBox}><View style={styles.subjectHead}><Text style={styles.subjectIndex}>SUBJECT {String(i + 1).padStart(2, '0')}</Text>{rows.length > 1 && <TouchableOpacity onPress={() => remove(i)}><Text style={styles.removeText}>Remove</Text></TouchableOpacity>}</View><TextInput value={row.name} onChangeText={t => update(i, 'name', t)} placeholder="Subject name" placeholderTextColor="#A3AEAD" style={styles.fieldInput} /><View style={styles.rowFields}><Field width="48%" label="MARK OBTAINED" value={row.mark} onChangeText={t => update(i, 'mark', t.replace(/[^0-9.]/g, ''))} placeholder="0" keyboardType="decimal-pad" /><Field width="48%" label="MAXIMUM MARK" value={row.max} onChangeText={t => update(i, 'max', t.replace(/[^0-9.]/g, ''))} placeholder="100" keyboardType="decimal-pad" /></View></View>)}
    <TouchableOpacity style={styles.addSubject} onPress={addSubject}><Text style={styles.addSubjectText}>＋  Add another subject</Text></TouchableOpacity>
    <View style={styles.preview}><Text style={styles.previewLabel}>SEMESTER TOTAL</Text><View style={styles.previewRow}><Text style={styles.previewMarks}>{sum.mark}<Text style={styles.previewOut}> / {sum.max}</Text></Text><Text style={styles.previewPct}>{pct(valid)}%</Text></View></View>
  </Sheet>;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.canvas },
  appLayout: { flex: 1, flexDirection: 'row', backgroundColor: COLORS.canvas },
  compactLayout: { flexDirection: 'column' },
  sidebar: { width: 236, flexShrink: 0, backgroundColor: COLORS.white, borderRightWidth: 1, borderRightColor: COLORS.line, paddingHorizontal: 15, paddingTop: 22, paddingBottom: 18 },
  sidebarBrand: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, marginBottom: 34 },
  sidebarLogo: { width: 32, height: 32, borderRadius: 10, marginRight: 9 },
  sidebarBrandText: { color: COLORS.ink, fontWeight: '800', letterSpacing: 1.5, fontSize: 13 },
  navCaption: { color: '#9AA5A9', fontSize: 8, fontWeight: '800', letterSpacing: 1.3, marginHorizontal: 11, marginBottom: 9 },
  navItems: { gap: 4 },
  navItem: { minHeight: 43, borderRadius: 10, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10, gap: 10 },
  navItemActive: { backgroundColor: COLORS.pale },
  navIcon: { width: 20, color: '#889693', fontSize: 16, textAlign: 'center' },
  navIconActive: { color: COLORS.teal, fontWeight: '700' },
  navLabel: { flex: 1, color: '#5F7074', fontSize: 11, fontWeight: '600' },
  navLabelActive: { color: COLORS.teal, fontWeight: '700' },
  navBadge: { color: COLORS.muted, backgroundColor: '#F0F3F2', fontSize: 7, fontWeight: '800', letterSpacing: .5, borderRadius: 5, paddingHorizontal: 5, paddingVertical: 3, overflow: 'hidden' },
  sidebarFooter: { marginTop: 'auto', marginHorizontal: 5, backgroundColor: '#F6F8F7', borderRadius: 11, padding: 12 },
  sidebarFooterTitle: { color: COLORS.muted, fontSize: 8, letterSpacing: 1, fontWeight: '800' },
  sidebarFooterText: { color: COLORS.muted, fontSize: 9, lineHeight: 14, marginTop: 5 },
  signOutButton: { marginTop: 11, borderRadius: 9, borderWidth: 1, borderColor: '#F1D2CF', backgroundColor: COLORS.white, paddingVertical: 9, alignItems: 'center' },
  signOutText: { color: '#B44F49', fontSize: 11, fontWeight: '700' },
  compactSignOut: { marginLeft: 8, borderRadius: 8, borderWidth: 1, borderColor: '#F1D2CF', backgroundColor: COLORS.white, paddingHorizontal: 10, paddingVertical: 6 },
  compactHeader: { backgroundColor: COLORS.white, borderBottomWidth: 1, borderBottomColor: COLORS.line, paddingTop: 10, paddingHorizontal: 15 },
  compactBrandRow: { height: 39, flexDirection: 'row', alignItems: 'center' },
  compactOnline: { flexDirection: 'row', alignItems: 'center', gap: 5, marginLeft: 'auto', backgroundColor: '#F3F6F5', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 5 },
  onlineDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: COLORS.teal },
  compactOnlineText: { fontSize: 8, color: COLORS.muted, letterSpacing: .7, fontWeight: '800' },
  compactNavItems: { gap: 6, paddingTop: 8, paddingBottom: 9 },
  compactNavItem: { minHeight: 35, borderRadius: 9, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10, gap: 6, borderWidth: 1, borderColor: 'transparent' },
  compactNavItemActive: { backgroundColor: COLORS.pale, borderColor: '#D5E9E3' },
  compactNavIcon: { color: '#889693', fontSize: 13 },
  compactNavLabel: { color: '#5F7074', fontSize: 9, fontWeight: '700' },
  compactNavBadge: { color: COLORS.muted, backgroundColor: '#F0F3F2', fontSize: 6, fontWeight: '800', borderRadius: 4, paddingHorizontal: 4, paddingVertical: 2, overflow: 'hidden' },
  contentArea: { flex: 1, minWidth: 0, backgroundColor: COLORS.canvas },
  contentAreaCompact: { width: '100%' },
  page: { paddingHorizontal: 22, paddingBottom: 34, paddingTop: 12 },
  pageHeader: { marginBottom: 25 },
  dashboardStats: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginBottom: 16 },
  dashboardStatCard: { flexGrow: 1, flexBasis: 170, backgroundColor: COLORS.white, borderRadius: 15, padding: 17, borderWidth: 1, borderColor: '#EEF1F0' },
  dashboardStatCardTeal: { backgroundColor: COLORS.pale },
  dashboardStatLabel: { color: COLORS.muted, fontSize: 8, letterSpacing: 1, fontWeight: '800' },
  dashboardStatValue: { color: COLORS.ink, fontSize: 28, fontWeight: '700', marginTop: 7 },
  dashboardStatNote: { color: COLORS.muted, fontSize: 9, marginTop: 4 },
  dashboardInfo: { flexDirection: 'row', gap: 11, backgroundColor: COLORS.white, borderWidth: 1, borderColor: COLORS.line, borderRadius: 13, padding: 15, marginTop: 4 },
  dashboardInfoIcon: { width: 25, height: 25, borderRadius: 13, backgroundColor: COLORS.pale, alignItems: 'center', justifyContent: 'center' },
  dashboardInfoIconText: { color: COLORS.teal, fontSize: 12, fontWeight: '800' },
  dashboardInfoTitle: { color: COLORS.ink, fontSize: 11, fontWeight: '700' },
  dashboardInfoText: { color: COLORS.muted, fontSize: 10, lineHeight: 15, marginTop: 4 },
  resultStudentRow: { flexDirection: 'row', alignItems: 'center', backgroundColor: COLORS.white, borderWidth: 1, borderColor: '#EEF1F0', borderRadius: 13, padding: 12, marginBottom: 9 },
  resultStudentInfo: { flex: 1, minWidth: 0, marginLeft: 11 },
  resultStudentPercent: { color: COLORS.teal, fontSize: 13, fontWeight: '800', marginHorizontal: 10 },
  plannedCard: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, maxWidth: 650, backgroundColor: COLORS.white, borderRadius: 15, borderWidth: 1, borderColor: COLORS.line, padding: 17 },
  plannedIcon: { width: 33, height: 33, borderRadius: 11, backgroundColor: COLORS.pale, alignItems: 'center', justifyContent: 'center' },
  plannedIconText: { color: COLORS.teal, fontSize: 15, fontWeight: '700' },
  plannedTitle: { color: COLORS.ink, fontSize: 12, fontWeight: '700' },
  plannedText: { color: COLORS.muted, fontSize: 10, lineHeight: 16, marginTop: 4 },
  topLine: { flexDirection: 'row', alignItems: 'center', marginBottom: 34 },
  brandMarkImage: { width: 30, height: 30, borderRadius: 10, marginRight: 9 },
  brand: { color: COLORS.ink, fontWeight: '800', letterSpacing: 1.7, fontSize: 13, flex: 1 },
  avatar: { width: 34, height: 34, backgroundColor: '#E3ECE9', borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: COLORS.teal, fontSize: 16 },
  eyebrow: { color: COLORS.teal, fontWeight: '700', letterSpacing: 1.6, fontSize: 10, marginBottom: 10 },
  heading: { fontSize: 34, lineHeight: 39, letterSpacing: -1.2, fontWeight: '700', color: COLORS.ink },
  subheading: { fontSize: 13, lineHeight: 20, color: COLORS.muted, marginTop: 10, maxWidth: 300 },
  summaryRow: { flexDirection: 'row', marginTop: 25, marginBottom: 31, gap: 10 },
  summaryCard: { flex: 1, backgroundColor: COLORS.white, borderRadius: 15, padding: 15, borderWidth: 1, borderColor: '#EEF1F0' },
  summaryValue: { fontSize: 25, fontWeight: '700', color: COLORS.ink },
  summaryLabel: { marginTop: 5, fontSize: 9, letterSpacing: 1.1, fontWeight: '700', color: COLORS.muted },
  attendancePanel: { backgroundColor: COLORS.white, borderRadius: 16, padding: 15, borderWidth: 1, borderColor: '#EEF1F0', marginTop: -16, marginBottom: 26 },
  attendancePanelHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  attendanceKicker: { color: COLORS.teal, fontSize: 8, letterSpacing: 1.2, fontWeight: '800' },
  attendanceTitle: { color: COLORS.ink, fontSize: 15, fontWeight: '700', marginTop: 3 },
  attendanceMarkButton: { borderRadius: 9, backgroundColor: COLORS.pale, paddingHorizontal: 11, paddingVertical: 8 },
  attendanceMarkButtonText: { color: COLORS.teal, fontSize: 10, fontWeight: '700' },
  attendanceStats: { flexDirection: 'row', marginTop: 15, paddingTop: 13, borderTopWidth: 1, borderTopColor: COLORS.line },
  attendanceStat: { flex: 1 },
  attendanceStatLabel: { color: COLORS.muted, fontSize: 8, letterSpacing: 1, fontWeight: '700' },
  attendanceStatValue: { color: COLORS.ink, fontSize: 14, fontWeight: '700', marginTop: 4 },
  attendanceStatSub: { color: COLORS.muted, fontSize: 9, marginTop: 3 },
  attendanceDivider: { width: 1, backgroundColor: COLORS.line, marginHorizontal: 13 },
  attendanceHistory: { marginTop: 13, borderTopWidth: 1, borderTopColor: COLORS.line },
  attendanceHistoryRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingTop: 10 },
  attendanceHistoryDate: { color: COLORS.ink, fontSize: 10, fontWeight: '600' },
  attendanceHistorySubject: { color: COLORS.muted, fontSize: 9, marginTop: 2 },
  attendanceBadge: { fontSize: 9, fontWeight: '700', paddingHorizontal: 9, paddingVertical: 5, borderRadius: 8, overflow: 'hidden' },
  attendancePresent: { color: '#16705B', backgroundColor: '#E7F5EF' },
  attendanceAbsent: { color: '#A84E48', backgroundColor: '#FFF0EE' },
  attendanceHint: { color: COLORS.muted, fontSize: 10, marginTop: 13, lineHeight: 15 },
  dailyPromptOverlay: { flex: 1, backgroundColor: 'rgba(18,36,42,0.48)', justifyContent: 'center', alignItems: 'center', padding: 20 },
  dailyPromptCard: { width: '100%', maxWidth: 410, borderRadius: 20, backgroundColor: COLORS.white, padding: 23, shadowColor: '#102A2C', shadowOpacity: 0.18, shadowRadius: 24, shadowOffset: { width: 0, height: 10 }, elevation: 9 },
  dailyPromptKicker: { color: COLORS.teal, fontSize: 9, fontWeight: '800', letterSpacing: 1.4 },
  dailyPromptTitle: { color: COLORS.ink, fontSize: 22, fontWeight: '750', marginTop: 8 },
  dailyPromptText: { color: COLORS.muted, fontSize: 12, lineHeight: 18, marginTop: 6, marginBottom: 18 },
  dailyPromptLabel: { color: COLORS.muted, fontSize: 8, letterSpacing: 1, fontWeight: '800', marginBottom: 6 },
  dailyPromptActions: { flexDirection: 'row', gap: 9, marginTop: 17 },
  dailyPresentButton: { flex: 1, minHeight: 45, borderRadius: 10, backgroundColor: COLORS.teal, alignItems: 'center', justifyContent: 'center' },
  dailyPresentText: { color: COLORS.white, fontSize: 12, fontWeight: '700' },
  dailyAbsentButton: { flex: 1, minHeight: 45, borderRadius: 10, backgroundColor: '#FFF0EE', alignItems: 'center', justifyContent: 'center' },
  dailyAbsentText: { color: '#A84E48', fontSize: 12, fontWeight: '700' },
  dailyCancelButton: { alignSelf: 'center', paddingHorizontal: 15, paddingVertical: 10, marginTop: 7 },
  dailyCancelText: { color: COLORS.muted, fontSize: 11, fontWeight: '600' },
  sectionTitle: { flexDirection: 'row', alignItems: 'baseline', marginBottom: 13 },
  sectionHeading: { color: COLORS.ink, fontSize: 17, fontWeight: '700', flex: 1 },
  count: { color: COLORS.muted, fontSize: 11 },
  search: { height: 46, borderRadius: 12, borderWidth: 1, borderColor: COLORS.line, backgroundColor: COLORS.white, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 13, marginBottom: 13 },
  searchIcon: { color: COLORS.teal, fontSize: 24, marginRight: 9 },
  searchInput: { flex: 1, color: COLORS.ink, fontSize: 12, paddingVertical: 0 },
  studentCard: { flexDirection: 'row', alignItems: 'center', padding: 13, backgroundColor: COLORS.white, borderWidth: 1, borderColor: '#EEF1F0', borderRadius: 14, marginBottom: 9 },
  studentCardMain: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center' },
  studentAvatar: { width: 42, height: 42, borderRadius: 14, backgroundColor: '#E9F2EF', alignItems: 'center', justifyContent: 'center' },
  studentAvatarText: { color: COLORS.teal, fontWeight: '700', fontSize: 12 },
  studentInfo: { flex: 1, marginLeft: 11 },
  studentName: { color: COLORS.ink, fontSize: 13, fontWeight: '700' },
  studentMeta: { color: COLORS.muted, fontSize: 10, marginTop: 4 },
  studentYear: { color: '#9AA5A9', fontSize: 9, marginTop: 3 },
  progressBox: { alignItems: 'center', marginRight: 8, minWidth: 48 },
  progressValue: { fontSize: 13, fontWeight: '700', color: COLORS.teal },
  progressDash: { fontSize: 15, color: COLORS.muted },
  progressLabel: { fontSize: 7, color: COLORS.muted, letterSpacing: .5, marginTop: 4 },
  chevron: { color: '#A9B3B2', fontSize: 24, marginLeft: 2 },
  deleteButton: { minWidth: 44, height: 34, borderRadius: 9, backgroundColor: '#FFF1EF', alignItems: 'center', justifyContent: 'center', marginLeft: 7, paddingHorizontal: 5 },
  deleteButtonText: { color: '#B95C54', fontSize: 9, fontWeight: '700' },
  addButton: { backgroundColor: COLORS.teal, borderRadius: 13, minHeight: 50, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', marginTop: 10, gap: 7 },
  addText: { color: COLORS.white, fontWeight: '700', fontSize: 13 },
  addPlus: { color: '#BEE1D7', fontSize: 20 },
  addArrow: { color: '#BEE1D7', fontSize: 16, position: 'absolute', right: 17 },
  footer: { textAlign: 'center', fontSize: 8, letterSpacing: 1.25, color: '#9AA5A9', marginTop: 25 },
  empty: { borderRadius: 14, borderWidth: 1, borderStyle: 'dashed', borderColor: '#CAD5D2', padding: 25, alignItems: 'center', backgroundColor: '#FBFCFB' },
  emptyTitle: { fontSize: 14, fontWeight: '700', color: COLORS.ink },
  emptyText: { fontSize: 11, color: COLORS.muted, marginTop: 5 },
  back: { marginBottom: 18, paddingVertical: 4, alignSelf: 'flex-start' },
  backText: { color: COLORS.teal, fontSize: 13, fontWeight: '700' },
  profileCard: { backgroundColor: COLORS.white, borderRadius: 18, padding: 18, borderWidth: 1, borderColor: '#EEF1F0' },
  profileTop: { flexDirection: 'row', alignItems: 'center' },
  profileHeadText: { flex: 1, marginHorizontal: 14 },
  studentAvatarLarge: { width: 60, height: 60, borderRadius: 18, backgroundColor: '#E9F2EF', alignItems: 'center', justifyContent: 'center' },
  studentAvatarLargeText: { color: COLORS.teal, fontWeight: '700', fontSize: 18 },
  editButton: { backgroundColor: COLORS.pale, paddingHorizontal: 14, paddingVertical: 9, borderRadius: 10 },
  editText: { color: COLORS.teal, fontSize: 12, fontWeight: '700' },
  profileName: { color: COLORS.ink, fontSize: 20, fontWeight: '700' },
  profileNameEmpty: { color: COLORS.muted, fontStyle: 'italic' },
  profileReg: { color: COLORS.muted, fontSize: 12, marginTop: 4 },
  profileProgress: { backgroundColor: '#FBF6EF', borderRadius: 14, padding: 14, marginTop: 18, borderWidth: 1, borderColor: '#F1E2CD' },
  profileProgressHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  profileProgressTitle: { color: COLORS.ink, fontSize: 13, fontWeight: '700' },
  profileProgressCount: { color: COLORS.muted, fontSize: 11 },
  profileProgressTrack: { height: 6, borderRadius: 3, backgroundColor: '#EFE3D1', overflow: 'hidden' },
  profileProgressFill: { height: '100%', borderRadius: 3, backgroundColor: COLORS.orange },
  profileProgressHint: { color: COLORS.muted, fontSize: 11, lineHeight: 16, marginTop: 9 },
  profileProgressButton: { alignSelf: 'flex-start', backgroundColor: COLORS.teal, borderRadius: 9, paddingHorizontal: 14, paddingVertical: 9, marginTop: 11 },
  profileProgressButtonText: { color: COLORS.white, fontSize: 12, fontWeight: '700' },
  profileDone: { backgroundColor: COLORS.pale, borderRadius: 12, paddingVertical: 10, paddingHorizontal: 14, marginTop: 18 },
  profileDoneText: { color: COLORS.teal, fontSize: 12, fontWeight: '700' },
  profileGroupTitle: { color: COLORS.muted, fontSize: 11, fontWeight: '700', letterSpacing: 0.6, textTransform: 'uppercase', marginTop: 20, marginBottom: 10 },
  profileGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' },
  infoTile: { width: '48.5%', backgroundColor: COLORS.canvas, borderRadius: 12, paddingVertical: 11, paddingHorizontal: 12, marginBottom: 8, borderWidth: 1, borderColor: COLORS.line },
  infoTileWide: { width: '100%' },
  infoTileLabel: { color: COLORS.muted, fontSize: 11, fontWeight: '600', marginBottom: 4 },
  infoTileValue: { color: COLORS.ink, fontSize: 14, fontWeight: '600' },
  infoTileEmpty: { color: COLORS.teal, fontSize: 13, fontWeight: '700' },
  dayTabs: { paddingBottom: 4 },
  dayTab: { minWidth: 78, paddingVertical: 9, paddingHorizontal: 12, borderRadius: 12, backgroundColor: COLORS.white, borderWidth: 1, borderColor: COLORS.line, marginRight: 8, alignItems: 'center' },
  dayTabActive: { backgroundColor: COLORS.pale, borderColor: '#CFE7E0' },
  dayTabText: { color: COLORS.ink, fontSize: 14, fontWeight: '700' },
  dayTabTextActive: { color: COLORS.teal },
  dayTabCount: { color: COLORS.muted, fontSize: 10, marginTop: 2 },
  periodRow: { flexDirection: 'row', alignItems: 'center', backgroundColor: COLORS.white, borderRadius: 13, borderWidth: 1, borderColor: COLORS.line, paddingVertical: 11, paddingHorizontal: 12, marginBottom: 8 },
  periodRowNow: { borderColor: '#9FD3C8', backgroundColor: '#F4FBF9' },
  periodRowDone: { opacity: 0.55 },
  periodTime: { width: 70 },
  periodTimeStart: { color: COLORS.ink, fontSize: 13, fontWeight: '700' },
  periodTimeEnd: { color: COLORS.muted, fontSize: 11, marginTop: 2 },
  periodBar: { width: 3, alignSelf: 'stretch', borderRadius: 2, backgroundColor: COLORS.line, marginRight: 12 },
  periodSubject: { color: COLORS.ink, fontSize: 14, fontWeight: '700' },
  periodMeta: { color: COLORS.muted, fontSize: 11, marginTop: 3 },
  periodBadge: { color: COLORS.white, backgroundColor: COLORS.teal, fontSize: 9, fontWeight: '800', letterSpacing: 0.8, borderRadius: 6, paddingHorizontal: 7, paddingVertical: 3, overflow: 'hidden', marginLeft: 8 },
  periodBadgeNext: { backgroundColor: COLORS.orange },
  timetableActions: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 6 },
  timetableNotice: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: COLORS.pale, borderRadius: 10, paddingVertical: 9, paddingHorizontal: 12, marginBottom: 10 },
  timetableNoticeText: { color: COLORS.teal, fontSize: 12, flex: 1, marginRight: 10 },
  timetableNoticeAction: { color: COLORS.teal, fontSize: 12, fontWeight: '800', textDecorationLine: 'underline' },
  copyPanel: { backgroundColor: COLORS.white, borderRadius: 12, borderWidth: 1, borderColor: COLORS.line, padding: 12, marginTop: 10 },
  copyPanelText: { color: COLORS.muted, fontSize: 12, lineHeight: 17, marginBottom: 8 },
  copyChips: { flexDirection: 'row', flexWrap: 'wrap' },
  copyChip: { borderRadius: 9, borderWidth: 1, borderColor: COLORS.line, backgroundColor: COLORS.canvas, paddingHorizontal: 11, paddingVertical: 7, marginRight: 6, marginBottom: 6 },
  copyChipText: { color: COLORS.ink, fontSize: 12, fontWeight: '600' },
  todayCard: { backgroundColor: COLORS.white, borderRadius: 16, borderWidth: 1, borderColor: COLORS.line, padding: 15, marginTop: 12, marginBottom: 4 },
  todayHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 10 },
  todayTitle: { color: COLORS.ink, fontSize: 15, fontWeight: '700' },
  todaySub: { color: COLORS.muted, fontSize: 11, marginTop: 2 },
  todayLink: { color: COLORS.teal, fontSize: 12, fontWeight: '700' },
  todayEmpty: { color: COLORS.muted, fontSize: 12, lineHeight: 17 },
  periodDayChips: { flexDirection: 'row', flexWrap: 'wrap', marginBottom: 14 },
  periodDayChip: { borderRadius: 9, borderWidth: 1, borderColor: COLORS.line, backgroundColor: COLORS.white, paddingHorizontal: 11, paddingVertical: 7, marginRight: 6, marginBottom: 6 },
  periodDayChipActive: { backgroundColor: COLORS.teal, borderColor: COLORS.teal },
  periodDayChipText: { color: COLORS.ink, fontSize: 12, fontWeight: '700' },
  periodDayChipTextActive: { color: COLORS.white },
  periodDelete: { alignSelf: 'flex-start', paddingVertical: 8, marginTop: 4 },
  periodDeleteText: { color: '#B44F49', fontSize: 12, fontWeight: '700' },
  backupNotice: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: COLORS.pale, borderRadius: 10, paddingVertical: 10, paddingHorizontal: 12, marginBottom: 12 },
  backupNoticeError: { backgroundColor: '#FBEDEC' },
  backupNoticeText: { color: COLORS.teal, fontSize: 12, lineHeight: 17, flex: 1, marginRight: 10 },
  backupCard: { backgroundColor: COLORS.white, borderRadius: 16, borderWidth: 1, borderColor: COLORS.line, padding: 16, marginBottom: 12, maxWidth: 680 },
  backupCardHead: { flexDirection: 'row', alignItems: 'flex-start', marginBottom: 12 },
  backupIcon: { width: 36, height: 36, borderRadius: 11, backgroundColor: COLORS.pale, alignItems: 'center', justifyContent: 'center', marginRight: 12 },
  backupIconText: { color: COLORS.teal, fontSize: 17, fontWeight: '800' },
  backupTitle: { color: COLORS.ink, fontSize: 15, fontWeight: '700' },
  backupText: { color: COLORS.muted, fontSize: 12, lineHeight: 17, marginTop: 3 },
  backupSummary: { backgroundColor: COLORS.canvas, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 4, marginBottom: 10 },
  backupSummaryRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 7, borderBottomWidth: 1, borderBottomColor: '#EEF1F0' },
  backupSummaryLabel: { color: COLORS.muted, fontSize: 12 },
  backupSummaryValue: { color: COLORS.ink, fontSize: 12, fontWeight: '700' },
  backupMeta: { color: COLORS.muted, fontSize: 11, marginBottom: 8 },
  backupFine: { color: '#98A4A3', fontSize: 10, lineHeight: 15, marginTop: 10 },
  backupLinkButton: { paddingHorizontal: 10, paddingVertical: 10, marginTop: 4 },
  backupLinkText: { color: COLORS.teal, fontSize: 12, fontWeight: '700' },
  backupPaste: { minHeight: 110, maxHeight: 220, borderWidth: 1, borderColor: COLORS.line, borderRadius: 10, padding: 10, color: COLORS.ink, fontSize: 11, textAlignVertical: 'top', backgroundColor: COLORS.white },
  backupPreview: { backgroundColor: '#FBF6EF', borderRadius: 12, borderWidth: 1, borderColor: '#F1E2CD', padding: 12 },
  backupPreviewTitle: { color: COLORS.ink, fontSize: 13, fontWeight: '700', marginBottom: 6 },
  backupCompareHead: { flexDirection: 'row', paddingBottom: 4 },
  backupCompareCol: { width: 90, textAlign: 'right', color: COLORS.muted, fontSize: 12 },
  backupWarning: { color: '#9A6A33', fontSize: 11, lineHeight: 16, marginTop: 10 },
  backupRestoreButton: { backgroundColor: COLORS.orange, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 10, marginRight: 8, marginTop: 4 },
  reportExportCard: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', backgroundColor: COLORS.white, borderRadius: 16, padding: 16, borderWidth: 1, borderColor: COLORS.line, marginBottom: 10 },
  reportExportTitle: { color: COLORS.ink, fontSize: 15, fontWeight: '700' },
  reportExportText: { color: COLORS.muted, fontSize: 12, lineHeight: 17, marginTop: 4, marginRight: 12 },
  reportExportButtons: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 10 },
  reportPrimaryButton: { backgroundColor: COLORS.teal, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 10, marginRight: 8, marginTop: 4 },
  reportPrimaryText: { color: COLORS.white, fontSize: 12, fontWeight: '700' },
  reportSecondaryButton: { backgroundColor: COLORS.pale, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 10, marginTop: 4 },
  reportSecondaryText: { color: COLORS.teal, fontSize: 12, fontWeight: '700' },
  reportNotice: { color: COLORS.teal, backgroundColor: COLORS.pale, fontSize: 12, borderRadius: 10, paddingVertical: 8, paddingHorizontal: 12, marginBottom: 10, overflow: 'hidden' },
  reportStats: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', marginTop: 4 },
  reportStat: { flexGrow: 1, flexBasis: 150, backgroundColor: COLORS.white, borderRadius: 14, padding: 14, borderWidth: 1, borderColor: COLORS.line, marginBottom: 8, marginHorizontal: 3 },
  reportStatTeal: { backgroundColor: COLORS.pale, borderColor: '#CFE7E0' },
  reportStatLabel: { color: COLORS.muted, fontSize: 10, fontWeight: '700', letterSpacing: 1 },
  reportStatValue: { color: COLORS.ink, fontSize: 26, fontWeight: '800', marginTop: 6 },
  reportStatNote: { color: COLORS.muted, fontSize: 11, marginTop: 2 },
  reportHighlights: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 4 },
  reportHighlight: { flexGrow: 1, flexBasis: 200, backgroundColor: COLORS.white, borderRadius: 12, padding: 12, borderWidth: 1, borderColor: COLORS.line, borderLeftWidth: 4, marginBottom: 8, marginHorizontal: 3 },
  reportHighlightLabel: { color: COLORS.muted, fontSize: 11, fontWeight: '600' },
  reportHighlightValue: { color: COLORS.ink, fontSize: 15, fontWeight: '700', marginTop: 4 },
  reportHighlightNote: { color: COLORS.muted, fontSize: 11, marginTop: 2 },
  reportSemester: { backgroundColor: COLORS.white, borderRadius: 14, padding: 14, borderWidth: 1, borderColor: COLORS.line, marginBottom: 10 },
  reportSemesterHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  reportSemesterTitle: { color: COLORS.ink, fontSize: 14, fontWeight: '700' },
  reportSemesterPercent: { color: COLORS.teal, fontSize: 16, fontWeight: '800' },
  reportBarTrack: { height: 6, borderRadius: 3, backgroundColor: COLORS.line, marginTop: 8, marginBottom: 8, overflow: 'hidden' },
  reportBarFill: { height: '100%', borderRadius: 3, backgroundColor: COLORS.teal },
  reportSubjectRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 7, borderTopWidth: 1, borderTopColor: '#F0F3F2' },
  reportSubjectName: { flex: 1, color: COLORS.ink, fontSize: 13, marginRight: 10 },
  reportSubjectMark: { color: COLORS.ink, fontSize: 13, fontWeight: '600' },
  reportTotalRow: { borderTopColor: COLORS.line },
  reportTotalText: { color: COLORS.ink, fontSize: 13, fontWeight: '800' },
  reportAttendRow: { flexDirection: 'row', marginBottom: 6 },
  reportAttendBox: { flex: 1, alignItems: 'center', paddingVertical: 8 },
  reportAttendValue: { color: COLORS.ink, fontSize: 22, fontWeight: '800' },
  reportAttendLabel: { color: COLORS.muted, fontSize: 11, marginTop: 2 },
  reportRecentTitle: { color: COLORS.muted, fontSize: 11, fontWeight: '700', letterSpacing: 0.6, textTransform: 'uppercase', marginTop: 6, marginBottom: 4 },
  profileMetaRow: { flexDirection: 'row', borderTopWidth: 1, borderTopColor: COLORS.line, marginTop: 17, paddingTop: 13 },
  metaLabel: { fontSize: 8, letterSpacing: 1, fontWeight: '700', color: COLORS.muted },
  metaValue: { fontSize: 11, color: COLORS.ink, fontWeight: '600', marginTop: 5 },
  resultCard: { backgroundColor: COLORS.ink, borderRadius: 17, padding: 18, marginTop: 13, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  resultLabel: { color: '#B5CCC8', fontSize: 9, letterSpacing: 1.3, fontWeight: '700' },
  resultPercent: { color: COLORS.white, fontSize: 37, fontWeight: '700', marginTop: 5 },
  percentSign: { color: '#8AD1BC', fontSize: 20 },
  resultMarks: { color: '#CFD9D7', fontSize: 10, marginTop: 1 },
  resultCircle: { width: 46, height: 46, borderRadius: 23, backgroundColor: '#29424A', alignItems: 'center', justifyContent: 'center' },
  resultCircleIcon: { color: '#8AD1BC', fontSize: 21 },
  semesterCard: { flexDirection: 'row', alignItems: 'center', borderRadius: 13, backgroundColor: COLORS.white, borderWidth: 1, borderColor: '#EEF1F0', padding: 11, marginBottom: 8 },
  semesterNumber: { width: 37, height: 37, borderRadius: 12, backgroundColor: COLORS.pale, justifyContent: 'center', alignItems: 'center' },
  semesterNumberText: { fontSize: 11, fontWeight: '700', color: COLORS.teal },
  semesterInfo: { flex: 1, marginLeft: 10 },
  semesterTitle: { color: COLORS.ink, fontSize: 12, fontWeight: '700' },
  semesterSub: { color: COLORS.muted, fontSize: 9, marginTop: 4 },
  semesterPercentWrap: { minWidth: 40, alignItems: 'center' },
  semesterPercent: { color: COLORS.teal, fontSize: 12, fontWeight: '700' },
  semesterAdd: { color: COLORS.teal, fontSize: 16 },
  overlay: { flex: 1, justifyContent: 'flex-end' },
  scrim: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(18,36,42,0.40)' },
  sheet: { backgroundColor: COLORS.canvas, height: '91%', borderTopLeftRadius: 23, borderTopRightRadius: 23, paddingHorizontal: 21, paddingBottom: 22 },
  sheetHandle: { width: 36, height: 4, borderRadius: 3, backgroundColor: '#CFD7D5', alignSelf: 'center', marginTop: 9, marginBottom: 17 },
  sheetHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 17 },
  sheetTitle: { color: COLORS.ink, fontWeight: '700', fontSize: 20 },
  sheetSubtitle: { color: COLORS.muted, fontSize: 11, marginTop: 4 },
  close: { width: 31, height: 31, borderRadius: 16, backgroundColor: '#E8EEEC', alignItems: 'center', justifyContent: 'center' },
  closeText: { color: COLORS.ink, fontSize: 21, lineHeight: 23 },
  sheetBody: { paddingBottom: 18 },
  fieldWrap: { marginBottom: 14 },
  fieldLabel: { color: COLORS.muted, fontWeight: '700', fontSize: 8, letterSpacing: 1.1, marginBottom: 6 },
  fieldInput: { borderWidth: 1, borderColor: COLORS.line, backgroundColor: COLORS.white, borderRadius: 10, height: 43, paddingHorizontal: 11, color: COLORS.ink, fontSize: 12 },
  fieldInputError: { borderColor: '#C76B63' },
  fieldError: { color: '#B44F49', fontSize: 10, lineHeight: 14, marginTop: 4 },
  authLoading: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: COLORS.canvas },
  authLoadingText: { color: COLORS.muted, fontSize: 13, fontWeight: '600' },
  authRoot: { flex: 1, backgroundColor: COLORS.canvas },
  authPage: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 18, paddingVertical: 32 },
  authPageWide: { paddingHorizontal: 40, paddingVertical: 48 },
  authShell: { width: '100%', maxWidth: 440 },
  authShellWide: { maxWidth: 980, flexDirection: 'row', backgroundColor: COLORS.white, borderRadius: 24, overflow: 'hidden', borderWidth: 1, borderColor: COLORS.line, shadowColor: COLORS.ink, shadowOpacity: 0.08, shadowRadius: 30, shadowOffset: { width: 0, height: 14 }, elevation: 6 },
  authHero: { flex: 1, backgroundColor: COLORS.teal, padding: 40, justifyContent: 'space-between', minHeight: 560 },
  authHeroBrand: { flexDirection: 'row', alignItems: 'center' },
  authHeroLogo: { width: 36, height: 36, borderRadius: 11, marginRight: 10, backgroundColor: COLORS.white },
  authHeroBrandText: { color: COLORS.white, fontWeight: '800', letterSpacing: 1.6, fontSize: 14 },
  authHeroTitle: { color: COLORS.white, fontSize: 30, lineHeight: 38, fontWeight: '800', marginBottom: 12, maxWidth: 380 },
  authHeroText: { color: '#D3EEE8', fontSize: 14, lineHeight: 21, marginBottom: 26, maxWidth: 360 },
  authHeroPoint: { flexDirection: 'row', alignItems: 'center', marginBottom: 12 },
  authHeroDot: { width: 22, height: 22, borderRadius: 11, backgroundColor: 'rgba(255,255,255,0.18)', alignItems: 'center', justifyContent: 'center', marginRight: 10 },
  authHeroDotText: { color: COLORS.white, fontSize: 11, fontWeight: '800' },
  authHeroPointText: { color: COLORS.white, fontSize: 13, fontWeight: '600' },
  authHeroFoot: { color: '#A9DCD2', fontSize: 11, letterSpacing: 0.6 },
  authCard: { width: '100%', backgroundColor: COLORS.white, borderRadius: 20, padding: 26, borderWidth: 1, borderColor: COLORS.line, shadowColor: COLORS.ink, shadowOpacity: 0.07, shadowRadius: 24, shadowOffset: { width: 0, height: 10 }, elevation: 4 },
  authCardWide: { flex: 1, maxWidth: 460, borderRadius: 0, borderWidth: 0, shadowOpacity: 0, elevation: 0, padding: 44, justifyContent: 'center' },
  authBrand: { flexDirection: 'row', alignItems: 'center', marginBottom: 22 },
  authTabs: { flexDirection: 'row', backgroundColor: COLORS.canvas, borderRadius: 12, padding: 4, marginBottom: 24, borderWidth: 1, borderColor: COLORS.line },
  authTab: { flex: 1, paddingVertical: 9, borderRadius: 9, alignItems: 'center' },
  authTabActive: { backgroundColor: COLORS.white, shadowColor: COLORS.ink, shadowOpacity: 0.08, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 2 },
  authTabText: { color: COLORS.muted, fontSize: 12, fontWeight: '700' },
  authTabTextActive: { color: COLORS.teal },
  authTitle: { color: COLORS.ink, fontSize: 24, fontWeight: '800', marginBottom: 6 },
  authSubtitle: { color: COLORS.muted, fontSize: 13, lineHeight: 19, marginBottom: 22 },
  authPasswordBox: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: COLORS.line, backgroundColor: COLORS.white, borderRadius: 10, height: 43 },
  authPasswordInput: { flex: 1, height: '100%', paddingHorizontal: 11, color: COLORS.ink, fontSize: 12 },
  authPasswordToggle: { paddingHorizontal: 12, height: '100%', justifyContent: 'center' },
  authPasswordToggleText: { color: COLORS.teal, fontSize: 11, fontWeight: '700' },
  authMigrationNote: { backgroundColor: COLORS.pale, color: COLORS.teal, fontSize: 11, lineHeight: 16, padding: 10, borderRadius: 10, marginBottom: 12 },
  authError: { backgroundColor: '#FBEDEC', color: '#B44F49', fontSize: 11, lineHeight: 16, padding: 10, borderRadius: 10, marginBottom: 12, borderWidth: 1, borderColor: '#F1D2CF' },
  authSubmitButton: { backgroundColor: COLORS.teal, borderRadius: 12, height: 48, alignItems: 'center', justifyContent: 'center', marginTop: 6 },
  authSubmitText: { color: COLORS.white, fontSize: 14, fontWeight: '800', letterSpacing: 0.3 },
  authSwitchRow: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', marginTop: 18, flexWrap: 'wrap' },
  authSwitchText: { color: COLORS.muted, fontSize: 12, marginRight: 6 },
  authSwitchLink: { color: COLORS.teal, fontSize: 12, fontWeight: '800' },
  authLocalNote: { color: '#98A4A3', fontSize: 10, lineHeight: 15, textAlign: 'center', marginTop: 22, paddingTop: 16, borderTopWidth: 1, borderTopColor: COLORS.line },
  rowFields: { flexDirection: 'row', justifyContent: 'space-between' },
  photoPickerRow: { flexDirection: 'row', alignItems: 'center', padding: 12, borderRadius: 13, backgroundColor: COLORS.white, borderWidth: 1, borderColor: COLORS.line, marginBottom: 16 },
  photoPickerAvatar: { width: 58, height: 58, borderRadius: 18, backgroundColor: '#E9F2EF' },
  photoPickerPlaceholder: { alignItems: 'center', justifyContent: 'center' },
  photoPickerInfo: { flex: 1, marginLeft: 12 },
  photoPickerButton: { borderWidth: 1, borderColor: '#B8D6CE', borderRadius: 8, alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 7, marginTop: 4 },
  photoPickerButtonText: { color: COLORS.teal, fontSize: 10, fontWeight: '700' },
  photoPickerHint: { color: COLORS.muted, fontSize: 9, marginTop: 4 },
  removePhoto: { color: '#B95C54', fontSize: 9, fontWeight: '600', padding: 5 },
  tip: { backgroundColor: COLORS.pale, borderRadius: 10, padding: 11, flexDirection: 'row', marginBottom: 14 },
  tipIcon: { color: COLORS.teal, fontWeight: '800', marginRight: 8 },
  tipText: { color: '#47756B', fontSize: 10, lineHeight: 15, flex: 1 },
  subjectBox: { backgroundColor: COLORS.white, borderRadius: 12, borderWidth: 1, borderColor: COLORS.line, padding: 11, marginBottom: 10 },
  subjectHead: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 9 },
  subjectIndex: { color: COLORS.muted, fontSize: 8, letterSpacing: 1.1, fontWeight: '700' },
  removeText: { color: '#B95C54', fontSize: 9 },
  addSubject: { borderWidth: 1, borderColor: '#B8D6CE', borderStyle: 'dashed', borderRadius: 10, padding: 12, alignItems: 'center' },
  addSubjectText: { color: COLORS.teal, fontWeight: '700', fontSize: 11 },
  preview: { marginTop: 15, backgroundColor: COLORS.ink, borderRadius: 12, padding: 14 },
  previewLabel: { color: '#B5CCC8', fontSize: 8, letterSpacing: 1.2, fontWeight: '700' },
  previewRow: { flexDirection: 'row', alignItems: 'baseline', marginTop: 5 },
  previewMarks: { flex: 1, color: COLORS.white, fontSize: 20, fontWeight: '700' },
  previewOut: { color: '#CFD9D7', fontSize: 12, fontWeight: '400' },
  previewPct: { color: '#8AD1BC', fontSize: 19, fontWeight: '700' },
});
