import React, { useEffect, useState, useRef } from "react";
import localforage from "localforage";
import QRCode from "qrcode";
import { Html5Qrcode } from "html5-qrcode";

/* ======================================================
   CONFIG & STYLES
====================================================== */

localforage.config({ name: "qrAttendanceV2" });

const ATT_KEY = "attendance_queue_v2";
const AUTH_KEY = "auth_token";
const API_BASE = "http://localhost:8000";

// Embedded CSS for a clean, modern look
const STYLES = `
  :root {
    --primary: #2563eb;
    --primary-dark: #1d4ed8;
    --bg: #f3f4f6;
    --card-bg: #ffffff;
    --text-main: #1f2937;
    --text-sub: #6b7280;
    --border: #e5e7eb;
    --success: #10b981;
    --warning: #f59e0b;
    --danger: #ef4444;
  }

  * { box-sizing: border-box; }

  body {
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    background-color: var(--bg);
    color: var(--text-main);
    margin: 0;
    -webkit-font-smoothing: antialiased;
  }

  .app-container {
    max-width: 600px;
    margin: 0 auto;
    min-height: 100vh;
    background: var(--bg);
    padding: 20px;
  }

  h2, h3, h4 { margin-top: 0; color: var(--text-main); }
  h2 { font-size: 1.5rem; font-weight: 700; margin-bottom: 1rem; }
  h3 { font-size: 1.25rem; font-weight: 600; margin-bottom: 0.75rem; }

  .card {
    background: var(--card-bg);
    border-radius: 12px;
    padding: 20px;
    box-shadow: 0 1px 3px rgba(0,0,0,0.1);
    margin-bottom: 20px;
    border: 1px solid var(--border);
  }

  .input-group { margin-bottom: 15px; }
  
  input, select {
    width: 100%;
    padding: 10px 12px;
    border: 1px solid var(--border);
    border-radius: 8px;
    font-size: 16px;
    transition: border-color 0.2s;
    background: #fff;
  }

  input:focus, select:focus {
    outline: none;
    border-color: var(--primary);
    box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.1);
  }

  .btn-row { display: flex; gap: 10px; flex-wrap: wrap; }

  button {
    cursor: pointer;
    background-color: var(--primary);
    color: white;
    border: none;
    padding: 10px 16px;
    border-radius: 8px;
    font-weight: 500;
    font-size: 14px;
    transition: background 0.2s;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  button:hover { background-color: var(--primary-dark); }
  
  button.secondary {
    background-color: white;
    color: var(--text-main);
    border: 1px solid var(--border);
  }
  button.secondary:hover { background-color: #f9fafb; }

  button.danger { background-color: var(--danger); }
  button.danger:hover { opacity: 0.9; }

  button.block { width: 100%; }

  .table-wrapper { overflow-x: auto; }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 14px;
  }
  
  th { text-align: left; color: var(--text-sub); font-weight: 600; padding: 8px; border-bottom: 1px solid var(--border); }
  td { padding: 10px 8px; border-bottom: 1px solid var(--border); color: var(--text-main); }
  tr:last-child td { border-bottom: none; }

  .badge {
    display: inline-block;
    padding: 2px 8px;
    border-radius: 99px;
    font-size: 12px;
    font-weight: 600;
  }
  .badge.success { background: #d1fae5; color: #065f46; }
  .badge.warning { background: #fef3c7; color: #92400e; }
  .badge.error { background: #fee2e2; color: #991b1b; }

  .scanner-container {
    background: #000;
    border-radius: 12px;
    overflow: hidden;
    margin-top: 20px;
  }

  .status-bar {
    font-size: 13px;
    color: var(--text-sub);
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 10px;
  }

  /* Helper classes */
  .mt-4 { margin-top: 1rem; }
  .mb-2 { margin-bottom: 0.5rem; }
  .text-sm { font-size: 0.875rem; }
  .text-gray { color: var(--text-sub); }
  .flex-between { display: flex; justify-content: space-between; align-items: center; }
`;

/* ------------------------------------------------------
   Helper Functions
------------------------------------------------------ */

async function saveLocal(record) {
  let q = (await localforage.getItem(ATT_KEY)) || [];
  q.push(record);
  await localforage.setItem(ATT_KEY, q);
}

async function getQueue() {
  return (await localforage.getItem(ATT_KEY)) || [];
}

async function setQueue(q) {
  await localforage.setItem(ATT_KEY, q);
}

function authHeaders(token) {
  return token ? { Authorization: "Bearer " + token } : {};
}

/* ======================================================
   MAIN APP COMPONENT
====================================================== */

export default function App() {
  /* -------------------- AUTH -------------------- */
  const [page, setPage] = useState("login");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [token, setToken] = useState(null);
  const [role, setRole] = useState(null);
  const [userId, setUserId] = useState(null);

  /* -------------------- TEACHER -------------------- */
  const [courses, setCourses] = useState([]);
  const [selectedCourse, setSelectedCourse] = useState("");
  const [sessions, setSessions] = useState([]);
  const [qrDataUrl, setQrDataUrl] = useState("");
  const [sessionAttendanceView, setSessionAttendanceView] = useState(null);

  /* -------------------- STUDENT -------------------- */
  const [groupedCourses, setGroupedCourses] = useState([]);

  /* -------------------- SYNC -------------------- */
  const [queue, setQueueState] = useState([]);
  const [status, setStatus] = useState("idle");

  /* -------------------- SCANNER -------------------- */
  const scannerRef = useRef(null);
  const scanLock = useRef(false);
  const [scanning, setScanning] = useState(false);

  /* ------------------------------------------------------
       INITIAL LOAD
   ------------------------------------------------------ */
  useEffect(() => {
    loadQueue();

    const stored = localStorage.getItem("auth");
    if (stored) {
      const obj = JSON.parse(stored);
      setToken(obj.token);
      setRole(obj.role);
      setUserId(obj.userId);

      if (obj.role === "teacher") {
        setPage("teacher");
        loadCourses(obj.token);
      } else {
        setPage("student");
        fetchMySessions(obj.token);
      }
    }

    // Auto sync on reconnect
    window.addEventListener("online", onOnlineForSync);

    // SW → App sync completion listener
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.addEventListener("message", (ev) => {
        if (ev.data?.type === "SYNC_DONE") {
          fetchMySessions();
          loadQueue();
          setStatus("idle");
        }
      });
    }

    return () => window.removeEventListener("online", onOnlineForSync);
  }, []);

  /* ------------------------------------------------------
       AUTO SYNC WHEN INTERNET RETURNS
   ------------------------------------------------------ */
  async function onOnlineForSync() {
    console.log("🌐 Online detected — trying background sync");

    if ("serviceWorker" in navigator) {
      try {
        const reg = await navigator.serviceWorker.ready;

        if ("sync" in reg) {
          await reg.sync.register("attendance-sync");
          return;
        }
      } catch (err) {
        console.warn("SW sync failed", err);
      }
    }

    await trySync();
  }

  /* ------------------------------------------------------
       LOAD QUEUE
   ------------------------------------------------------ */
  async function loadQueue() {
    const q = await getQueue();
    setQueueState(q);
  }

  /* ------------------------------------------------------
       AUTH
   ------------------------------------------------------ */

  async function register(roleChoice) {
    if (!username || !password) return alert("Enter username and password");

    const res = await fetch(API_BASE + "/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password, role: roleChoice }),
    });

    if (res.ok) alert("Registered! Now login.");
    else alert("Registration failed");
  }

  async function login() {
    if (!username || !password) return alert("Enter credentials");

    try {
      // CHANGE 1: Use FormData instead of JSON
      const formData = new FormData();
      formData.append("username", username);
      formData.append("password", password);

      const res = await fetch(API_BASE + "/auth/login", {
        method: "POST",
        // CHANGE 2: Do NOT set Content-Type header manually for FormData
        body: formData, 
      });

      // CHANGE 3: Better error handling
      if (!res.ok) {
        const errorData = await res.json();
        console.error("Login Error Details:", errorData);
        alert("Login Failed: " + (errorData.detail || "Check console for details"));
        return;
      }

      const j = await res.json();
      setToken(j.access_token);
      setRole(j.role);
      setUserId(j.user_id);

      // ... save to local storage (same as before) ...
      localStorage.setItem("auth", JSON.stringify({ token: j.access_token, role: j.role, userId: j.user_id }));
      await localforage.setItem(AUTH_KEY, j.access_token);

      if (j.role === "teacher") {
        setPage("teacher");
        await loadCourses(j.access_token);
      } else {
        setPage("student");
        await fetchMySessions(j.access_token);
      }
      
      // ... sync logic (same as before) ...
      if ("serviceWorker" in navigator) {
        try {
          const reg = await navigator.serviceWorker.ready;
          if ("sync" in reg) await reg.sync.register("attendance-sync");
        } catch {}
      }
      await trySync();

    } catch (err) {
      console.error("Network Error:", err);
      alert("Network Error: Is the backend server running on port 8000?");
    }
  }

  function logout() {
    localStorage.removeItem("auth");
    localforage.removeItem(AUTH_KEY);
    setToken(null);
    setRole(null);
    setUserId(null);

    setCourses([]);
    setGroupedCourses([]);
    setSessions([]);
    setQrDataUrl("");

    setPage("login");
  }

  /* ------------------------------------------------------
       TEACHER FUNCTIONS
   ------------------------------------------------------ */

  async function loadCourses(tok = token) {
    const res = await fetch(API_BASE + "/courses", { headers: authHeaders(tok) });
    if (res.ok) {
      const j = await res.json();
      setCourses(j.courses);
    }
  }

  async function createCourse() {
    const name = prompt("Course name:");
    if (!name) return;

    const res = await fetch(API_BASE + "/courses", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders(token) },
      body: JSON.stringify({ name }),
    });

    if (res.ok) loadCourses();
    else alert("Failed to create course");
  }

  async function loadSessionsForCourse(courseId) {
    const res = await fetch(`${API_BASE}/courses/${courseId}/sessions`, {
      headers: authHeaders(token),
    });

    const j = await res.json();
    setSessions(j.sessions || []);
    setSessionAttendanceView(null);
    setQrDataUrl("");
  }

  async function createSession() {
    if (!selectedCourse) return alert("Select a course");

    const res = await fetch(API_BASE + "/sessions", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders(token) },
      body: JSON.stringify({ course_id: selectedCourse }),
    });

    if (!res.ok) return alert("Failed to create session");

    const j = await res.json();
    const dataUrl = await QRCode.toDataURL(JSON.stringify(j.qr_payload));
    setQrDataUrl(dataUrl);

    loadSessionsForCourse(selectedCourse);
  }

  async function showQRForSession(sessionId) {
    const res = await fetch(`${API_BASE}/sessions/${sessionId}/qr`, {
      headers: authHeaders(token),
    });

    const j = await res.json();
    const dataUrl = await QRCode.toDataURL(JSON.stringify(j.qr_payload));
    setQrDataUrl(dataUrl);
  }

  async function viewSessionAttendance(sessionId) {
    const res = await fetch(`${API_BASE}/attendance/session/${sessionId}`, {
      headers: authHeaders(token),
    });

    const j = await res.json();
    setSessionAttendanceView({
      sessionId,
      records: j.attendance || [],
    });
  }

  /* ------------------------------------------------------
       STUDENT FUNCTIONS
   ------------------------------------------------------ */

  async function fetchMySessions(tok = token) {
    tok = tok || (await localforage.getItem(AUTH_KEY));
    if (!tok) return;

    const res = await fetch(`${API_BASE}/attendance/my-sessions`, {
      headers: authHeaders(tok),
    });

    if (res.ok) {
      const j = await res.json();
      setGroupedCourses(j.courses || []);
    }
  }

  /* ------------------------------------------------------
       SCANNING WITH DEBOUNCE FIX 🔥
   ------------------------------------------------------ */

  async function startScan() {
    scanLock.current = false; 
    setScanning(true);

    const qr = new Html5Qrcode("reader");
    scannerRef.current = qr;

    try {
      await qr.start(
        { facingMode: "environment" },
        { fps: 10, qrbox: 250 },
        async (decodedText) => {
          if (scanLock.current) return; 
          scanLock.current = true;      

          try {
            const payload = JSON.parse(decodedText);
            await handleScannedPayload(payload);
          } catch {
            alert("Invalid QR format");
          }

          await stopScan(); 
        }
      );
    } catch (err) {
      alert("Camera error " + err);
      setScanning(false);
    }
  }

  async function stopScan() {
    setScanning(false);
    if (scannerRef.current) {
      try {
        await scannerRef.current.stop();
        await scannerRef.current.clear();
      } catch {}
      scannerRef.current = null;
    }
  }

  /* ------------------------------------------------------
       HANDLE SCANNED PAYLOAD
   ------------------------------------------------------ */

  async function handleScannedPayload(payload) {
    const existing = await getQueue();

    if (existing.some((r) => r.session_id === payload.session_id)) {
      console.log("Duplicate scan ignored");
      return;
    }

    const rec = {
      client_tx_id: crypto.randomUUID(),
      session_id: payload.session_id,
      device_id: navigator.userAgent,
      marked_at: new Date().toISOString(),
    };

    await saveLocal(rec);
    await loadQueue();

    if ("serviceWorker" in navigator) {
      try {
        const reg = await navigator.serviceWorker.ready;
        if ("sync" in reg) {
          await reg.sync.register("attendance-sync");
          return;
        }
      } catch {}
    }

    await trySync();
  }

  /* ------------------------------------------------------
       SYNC QUEUE
   ------------------------------------------------------ */

  async function trySync() {
    let tok = token || (await localforage.getItem(AUTH_KEY));
    if (!tok || !navigator.onLine) return;

    const q = await getQueue();
    if (q.length === 0) return;

    setStatus("syncing");

    try {
      const payload = q.map((r) => ({
        client_tx_id: r.client_tx_id,
        session_id: r.session_id,
        student_id: "ignored",
        device_id: r.device_id,
        marked_at: r.marked_at,
      }));

      const res = await fetch(API_BASE + "/attendance/batch", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders(tok) },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        setStatus("sync-failed");
        return;
      }

      const json = await res.json();

      const done = new Set(
        json.results
          .filter((r) =>
            ["accepted", "already_marked", "duplicate", "invalid_session"].includes(
              r.status
            )
          )
          .map((r) => r.client_tx_id)
      );

      await setQueue(q.filter((item) => !done.has(item.client_tx_id)));
      await loadQueue();
      await fetchMySessions(tok);

      setStatus("idle");
    } catch {
      setStatus("sync-failed");
    }
  }

  /* ------------------------------------------------------
       UI RENDERING
   ------------------------------------------------------ */

  return (
    <>
      <style>{STYLES}</style>
      <div className="app-container">
        
        {/* ---------------- LOGIN PAGE ---------------- */}
        {page === "login" && (
          <div style={{ maxWidth: 400, margin: "40px auto" }}>
            <div className="card">
              <h2 style={{ textAlign: "center" }}>QR Attendance</h2>
              <p className="text-gray" style={{ textAlign: "center", marginBottom: 20 }}>
                Sign in to continue
              </p>

              <div className="input-group">
                <input
                  placeholder="Username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                />
              </div>
              <div className="input-group">
                <input
                  type="password"
                  placeholder="Password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>

              <button className="block" onClick={login}>
                Login
              </button>

              <div style={{ marginTop: 20, borderTop: "1px solid #e5e7eb", paddingTop: 20 }}>
                <p className="text-sm text-gray" style={{ textAlign: "center" }}>
                  New here? Register as:
                </p>
                <div className="btn-row" style={{ justifyContent: "center", marginTop: 10 }}>
                  <button className="secondary" onClick={() => register("student")}>
                    Student
                  </button>
                  <button className="secondary" onClick={() => register("teacher")}>
                    Teacher
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ---------------- TEACHER DASHBOARD ---------------- */}
        {page === "teacher" && (
          <div>
            <div className="card flex-between">
              <div>
                <h2 style={{ marginBottom: 0 }}>Teacher Portal</h2>
                <div className="text-sm text-gray">Logged in as <b>{username}</b></div>
              </div>
              <button className="secondary" onClick={logout}>Logout</button>
            </div>

            <div className="card">
              <div className="flex-between mb-2">
                <h3>Manage Courses</h3>
                <button className="secondary" onClick={() => loadCourses()}>Refresh</button>
              </div>
              
              <div className="btn-row mb-2">
                <button onClick={createCourse}>+ New Course</button>
              </div>

              <div className="input-group mt-4">
                <select
                  value={selectedCourse}
                  onChange={(e) => {
                    setSelectedCourse(e.target.value);
                    loadSessionsForCourse(e.target.value);
                  }}
                >
                  <option value="">-- Select a Course --</option>
                  {courses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>

              {selectedCourse && (
                <div className="mt-4">
                  <button onClick={createSession}>Create Session + Generate QR</button>
                </div>
              )}
            </div>

            {qrDataUrl && (
              <div className="card" style={{ textAlign: "center" }}>
                <h3>Session QR Code</h3>
                <div style={{ background: "white", padding: 10, display: "inline-block", border: "1px solid #eee" }}>
                  <img src={qrDataUrl} width="260" alt="QR Code" />
                </div>
                <p className="text-sm text-gray">Project this for students to scan</p>
              </div>
            )}

            {sessions.length > 0 && (
              <div className="card">
                <h3>Active Sessions</h3>
                {sessions.map((s) => (
                  <div key={s.session_id} style={{ border: "1px solid #eee", padding: 15, borderRadius: 8, marginBottom: 10 }}>
                    <div className="flex-between">
                      <span style={{ fontWeight: 500 }}>ID: {s.session_id}</span>
                      <div className="btn-row">
                        <button className="secondary" onClick={() => showQRForSession(s.session_id)}>
                          QR
                        </button>
                        <button className="secondary" onClick={() => viewSessionAttendance(s.session_id)}>
                          View
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {sessionAttendanceView && (
              <div className="card">
                <h3>Attendance: {sessionAttendanceView.sessionId}</h3>
                {sessionAttendanceView.records.length === 0 ? (
                  <p className="text-gray">No students have marked attendance yet.</p>
                ) : (
                  <div className="table-wrapper">
                    <table>
                      <thead>
                        <tr>
                          <th>Student</th>
                          <th>Time</th>
                          <th>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {sessionAttendanceView.records.map((r, i) => (
                          <tr key={i}>
                            <td>{r.student_username}</td>
                            <td>{r.marked_at ? new Date(r.marked_at).toLocaleTimeString() : "-"}</td>
                            <td>
                               <span className="badge success">{r.status}</span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* ---------------- STUDENT DASHBOARD ---------------- */}
        {page === "student" && (
          <div>
            <div className="card flex-between">
              <div>
                <h2 style={{ marginBottom: 0 }}>Student Portal</h2>
                <div className="text-sm text-gray">Logged in as <b>{username}</b></div>
              </div>
              <button className="secondary" onClick={logout}>Logout</button>
            </div>

            <div className="card">
              <h3>Action Center</h3>
              <button 
                className={`block ${scanning ? 'danger' : ''}`} 
                style={{ fontSize: 18, padding: 15 }}
                onClick={() => (!scanning ? startScan() : stopScan())}
              >
                {scanning ? "Stop Scanning" : "📷 Scan QR Code"}
              </button>

              <div className="scanner-container">
                <div id="reader"></div>
              </div>

              <div className="flex-between mt-4">
                <button className="secondary" onClick={trySync}>Force Sync</button>
                <button className="secondary" onClick={() => fetchMySessions()}>Refresh List</button>
              </div>
            </div>

            {/* Queue Status */}
            <div className="card">
              <div className="flex-between">
                <h3>Sync Queue</h3>
                <span className={`badge ${queue.length > 0 ? 'warning' : 'success'}`}>
                    {queue.length} pending
                </span>
              </div>
              <div className="text-sm text-gray mb-2">
                Network Status: <b>{status === 'idle' ? 'Ready' : status}</b>
              </div>
              
              {queue.length > 0 && (
                <ul style={{ margin: 0, paddingLeft: 20 }}>
                  {queue.map((q, i) => (
                    <li key={i} className="text-sm">
                      {q.session_id} <span className="text-gray">({new Date(q.marked_at).toLocaleTimeString()})</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="card">
              <h3>Attendance History</h3>
              {groupedCourses.length === 0 && <p className="text-gray">No attendance records found.</p>}

              {groupedCourses.map((c) => (
                <div key={c.course_id} style={{ marginBottom: 20 }}>
                  <h4 style={{ borderBottom: "2px solid #f3f4f6", paddingBottom: 8 }}>{c.course_name}</h4>
                  <div className="table-wrapper">
                    <table>
                      <thead>
                        <tr>
                          <th>Session</th>
                          <th>Date</th>
                          <th>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {c.sessions.map((s) => (
                          <tr key={s.session_id}>
                            <td>{s.session_id.substring(0, 8)}...</td>
                            <td>
                              {s.marked_at
                                ? new Date(s.marked_at).toLocaleDateString() + " " + new Date(s.marked_at).toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'})
                                : "-"}
                            </td>
                            <td>
                              {s.status === "synced" ? (
                                <span className="badge success">Marked</span>
                              ) : s.status === "pending" ? (
                                <span className="badge warning">Pending</span>
                              ) : (
                                <span className="badge error">Failed</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </>
  );
}