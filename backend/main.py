from fastapi import FastAPI, HTTPException, Depends, Header
from fastapi.security import OAuth2PasswordRequestForm
from pydantic import BaseModel
import sqlite3
import uuid
from fastapi.middleware.cors import CORSMiddleware
import json
import hashlib
import time
from typing import Optional, List
from jose import JWTError, jwt

DB = "attendance.db"
JWT_SECRET = "CHANGE_THIS_SECRET"  # replace for production
ALGORITHM = "HS256"
ACCESS_TOKEN_EXPIRE_SECONDS = 60 * 60 * 24

# ---------- DB INIT ----------
def init_db():
    conn = sqlite3.connect(DB)
    cur = conn.cursor()
    cur.execute("""
    CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        username TEXT UNIQUE,
        password_hash TEXT,
        role TEXT,
        created_at TEXT
    )""")
    cur.execute("""
    CREATE TABLE IF NOT EXISTS courses (
        id TEXT PRIMARY KEY,
        name TEXT,
        teacher_id TEXT,
        created_at TEXT
    )""")
    cur.execute("""
    CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        course_id TEXT,
        start_ts TEXT,
        end_ts TEXT,
        qr_payload TEXT,
        created_at TEXT
    )""")
    cur.execute("""
    CREATE TABLE IF NOT EXISTS attendance (
        id TEXT PRIMARY KEY,
        session_id TEXT,
        student_id TEXT,
        device_id TEXT,
        client_tx_id TEXT,
        marked_at TEXT,
        status TEXT,
        server_received_at TEXT
    )""")
    conn.commit()
    conn.close()

init_db()

# ---------- APP ----------
app = FastAPI(title="QR Attendance - Final Backend")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# ---------- HELPERS ----------
def get_db():
    return sqlite3.connect(DB)

def hash_password(pw: str):
    return hashlib.sha256(pw.encode()).hexdigest()

def create_access_token(data: dict, expires_delta: Optional[int] = None):
    payload = data.copy()
    expire = int(time.time()) + (expires_delta or ACCESS_TOKEN_EXPIRE_SECONDS)
    payload.update({"exp": expire})
    return jwt.encode(payload, JWT_SECRET, algorithm=ALGORITHM)

def decode_token(token: str):
    try:
        return jwt.decode(token, JWT_SECRET, algorithms=[ALGORITHM])
    except JWTError:
        return None

# ---------- DEPENDENCY ----------
def get_current_user(authorization: Optional[str] = Header(None)):
    if not authorization:
        raise HTTPException(status_code=401, detail="Missing authorization header")
    parts = authorization.split()
    if len(parts) != 2 or parts[0].lower() != "bearer":
        raise HTTPException(status_code=401, detail="Invalid authorization header")
    payload = decode_token(parts[1])
    if not payload:
        raise HTTPException(status_code=401, detail="Invalid or expired token")
    return payload

# ---------- MODELS ----------
class RegisterModel(BaseModel):
    username: str
    password: str
    role: str

# NOTE: LoginModel removed because we use OAuth2PasswordRequestForm now

class CourseCreate(BaseModel):
    name: str

class SessionCreate(BaseModel):
    course_id: str
    start_ts: Optional[str] = None
    end_ts: Optional[str] = None

class AttendanceRecord(BaseModel):
    client_tx_id: str
    session_id: str
    student_id: str
    device_id: Optional[str] = None
    marked_at: str

# ---------- AUTH ----------
@app.post("/auth/register")
def register(u: RegisterModel):
    if u.role not in ("student", "teacher"):
        raise HTTPException(status_code=400, detail="role must be student or teacher")
    conn = get_db()
    cur = conn.cursor()
    cur.execute("SELECT id FROM users WHERE username=?", (u.username,))
    if cur.fetchone():
        conn.close()
        raise HTTPException(status_code=400, detail="username exists")
    user_id = str(uuid.uuid4())
    cur.execute("INSERT INTO users (id, username, password_hash, role, created_at) VALUES (?, ?, ?, ?, datetime('now'))",
                (user_id, u.username, hash_password(u.password), u.role))
    conn.commit()
    conn.close()
    return {"id": user_id, "username": u.username, "role": u.role}

@app.post("/auth/login")
def login(form_data: OAuth2PasswordRequestForm = Depends()):
    """
    COMPATIBILITY FIX: 
    Uses OAuth2PasswordRequestForm to accept 'application/x-www-form-urlencoded'
    which is what FormData() sends from the frontend.
    """
    conn = get_db()
    cur = conn.cursor()
    
    # form_data.username and form_data.password come from the form body
    cur.execute("SELECT id, password_hash, role FROM users WHERE username=?", (form_data.username,))
    row = cur.fetchone()
    conn.close()
    
    if not row or hash_password(form_data.password) != row[1]:
        raise HTTPException(status_code=401, detail="Invalid credentials")
    
    user_id = row[0]
    role = row[2]
    
    token = create_access_token({"sub": user_id, "username": form_data.username, "role": role})
    
    return {
        "access_token": token, 
        "token_type": "bearer", 
        "role": role, 
        "user_id": user_id
    }

# ---------- COURSES ----------
@app.post("/courses")
def create_course(c: CourseCreate, user=Depends(get_current_user)):
    if user.get("role") != "teacher":
        raise HTTPException(status_code=403, detail="only teachers can create courses")
    conn = get_db()
    cur = conn.cursor()
    course_id = str(uuid.uuid4())
    cur.execute("INSERT INTO courses (id, name, teacher_id, created_at) VALUES (?, ?, ?, datetime('now'))",
                (course_id, c.name, user.get("sub")))
    conn.commit()
    conn.close()
    return {"id": course_id, "name": c.name}

@app.get("/courses")
def list_courses(user=Depends(get_current_user)):
    conn = get_db()
    cur = conn.cursor()
    if user.get("role") == "teacher":
        cur.execute("SELECT id, name FROM courses WHERE teacher_id=?", (user.get("sub"),))
    else:
        cur.execute("SELECT id, name FROM courses")
    rows = cur.fetchall()
    conn.close()
    return {"courses": [{"id": r[0], "name": r[1]} for r in rows]}

# ---------- SESSIONS ----------
@app.post("/sessions")
def create_session(s: SessionCreate, user=Depends(get_current_user)):
    if user.get("role") != "teacher":
        raise HTTPException(status_code=403, detail="only teachers can create sessions")
    conn = get_db()
    cur = conn.cursor()
    cur.execute("SELECT teacher_id FROM courses WHERE id=?", (s.course_id,))
    row = cur.fetchone()
    if not row or row[0] != user.get("sub"):
        conn.close()
        raise HTTPException(status_code=403, detail="course not found or not owned by teacher")
    session_id = str(uuid.uuid4())
    qr_payload = {"session_id": session_id, "course_id": s.course_id, "start_ts": s.start_ts, "end_ts": s.end_ts}
    cur.execute("INSERT INTO sessions (id, course_id, start_ts, end_ts, qr_payload, created_at) VALUES (?, ?, ?, ?, ?, datetime('now'))",
                (session_id, s.course_id, s.start_ts, s.end_ts, json.dumps(qr_payload)))
    conn.commit()
    conn.close()
    return {"session_id": session_id, "qr_payload": qr_payload}

@app.get("/courses/{course_id}/sessions")
def get_sessions(course_id: str, user=Depends(get_current_user)):
    conn = get_db()
    cur = conn.cursor()
    cur.execute("""
        SELECT id, start_ts, end_ts FROM sessions 
        WHERE course_id=?
        ORDER BY created_at DESC
    """, (course_id,))
    rows = cur.fetchall()
    conn.close()
    return {"sessions": [{"session_id": r[0], "start_ts": r[1], "end_ts": r[2]} for r in rows]}

@app.get("/sessions/{session_id}/qr")
def get_qr(session_id: str, user=Depends(get_current_user)):
    conn = get_db()
    cur = conn.cursor()
    cur.execute("SELECT qr_payload FROM sessions WHERE id=?", (session_id,))
    row = cur.fetchone()
    conn.close()
    if not row:
        raise HTTPException(status_code=404, detail="session not found")
    return {"qr_payload": json.loads(row[0])}

# ---------- ATTENDANCE ----------
@app.post("/attendance/batch")
def batch_attendance(records: List[AttendanceRecord], user=Depends(get_current_user)):
    if user.get("role") != "student":
        raise HTTPException(status_code=403, detail="only students can mark attendance")
    student_sub = user.get("sub")
    conn = get_db()
    cur = conn.cursor()
    results = []
    for r in records:
        # STRICT: if student already marked for this session -> already_marked
        cur.execute("SELECT id FROM attendance WHERE session_id=? AND student_id=?", (r.session_id, student_sub))
        if cur.fetchone():
            results.append({"client_tx_id": r.client_tx_id, "status": "already_marked"})
            continue
        # session exists?
        cur.execute("SELECT id FROM sessions WHERE id=?", (r.session_id,))
        if not cur.fetchone():
            results.append({"client_tx_id": r.client_tx_id, "status": "invalid_session"})
            continue
        rec_id = str(uuid.uuid4())
        cur.execute("""INSERT INTO attendance
            (id, session_id, student_id, device_id, client_tx_id, marked_at, status, server_received_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
        """, (rec_id, r.session_id, student_sub, r.device_id, r.client_tx_id, r.marked_at, "synced"))
        results.append({"client_tx_id": r.client_tx_id, "status": "accepted"})
    conn.commit()
    conn.close()
    return {"results": results}

@app.get("/attendance/my-status/{session_id}")
def my_status(session_id: str, user=Depends(get_current_user)):
    if user.get("role") != "student":
        raise HTTPException(status_code=403, detail="Only students can check status")
    student_sub = user.get("sub")
    conn = get_db()
    cur = conn.cursor()
    cur.execute("SELECT status, server_received_at FROM attendance WHERE session_id=? AND student_id=?", (session_id, student_sub))
    row = cur.fetchone()
    conn.close()
    if not row:
        return {"status": "not_marked"}
    return {"status": row[0], "server_received_at": row[1]}

@app.get("/attendance/my-sessions")
def my_sessions(user=Depends(get_current_user)):
    if user.get("role") != "student":
        raise HTTPException(status_code=403, detail="Only students can fetch their sessions")
    student_sub = user.get("sub")
    conn = get_db()
    cur = conn.cursor()
    cur.execute("""
        SELECT c.id as course_id, c.name as course_name,
               s.id as session_id, s.start_ts, s.end_ts,
               a.status as att_status, a.marked_at as att_marked_at
        FROM courses c
        JOIN sessions s ON s.course_id = c.id
        LEFT JOIN attendance a ON a.session_id = s.id AND a.student_id = ?
        ORDER BY c.name ASC, s.created_at DESC
    """, (student_sub,))
    rows = cur.fetchall()
    conn.close()
    courses = {}
    for course_id, course_name, session_id, start_ts, end_ts, att_status, att_marked_at in rows:
        if course_id not in courses:
            courses[course_id] = {"course_id": course_id, "course_name": course_name, "sessions": []}
        status = att_status if att_status else "not_marked"
        courses[course_id]["sessions"].append({
            "session_id": session_id,
            "start_ts": start_ts,
            "end_ts": end_ts,
            "status": status,
            "marked_at": att_marked_at
        })
    return {"courses": list(courses.values())}

@app.get("/attendance/session/{session_id}")
def get_attendance(session_id: str, user=Depends(get_current_user)):
    conn = get_db()
    cur = conn.cursor()
    if user.get("role") == "teacher":
        # ensure teacher owns the course for this session
        cur.execute("SELECT course_id FROM sessions WHERE id=?", (session_id,))
        srow = cur.fetchone()
        if not srow:
            conn.close()
            raise HTTPException(status_code=404, detail="session not found")
        course_id = srow[0]
        cur.execute("SELECT teacher_id FROM courses WHERE id=?", (course_id,))
        crow = cur.fetchone()
        if not crow or crow[0] != user.get("sub"):
            conn.close()
            raise HTTPException(status_code=403, detail="Not authorized to view this session")
        # return attendance rows with student username (join)
        cur.execute("""
            SELECT a.student_id, u.username, a.marked_at, a.status, a.server_received_at
            FROM attendance a
            JOIN users u ON a.student_id = u.id
            WHERE a.session_id=?
            ORDER BY a.marked_at DESC
        """, (session_id,))
        rows = cur.fetchall()
        conn.close()
        return {"attendance": [{"student_id": r[0], "student_username": r[1], "marked_at": r[2], "status": r[3], "server_received_at": r[4]} for r in rows]}
    elif user.get("role") == "student":
        student_sub = user.get("sub")
        cur.execute("SELECT a.student_id, u.username, a.marked_at, a.status, a.server_received_at FROM attendance a JOIN users u ON a.student_id=u.id WHERE a.session_id=? AND a.student_id=?", (session_id, student_sub))
        row = cur.fetchone()
        conn.close()
        if not row:
            return {"attendance": []}
        return {"attendance": [{"student_id": row[0], "student_username": row[1], "marked_at": row[2], "status": row[3], "server_received_at": row[4]}]}
    else:
        conn.close()
        raise HTTPException(status_code=403, detail="Not authorized")