# Backend (FastAPI) - QR Attendance Prototype v2

## Quick start (Python 3.10+)

1. Create virtual environment and install:
   ```
   python -m venv venv
   source venv/bin/activate   # on Windows: venv\Scripts\activate
   pip install -r requirements.txt
   ```

2. Run server:
   ```
   uvicorn main:app --reload --host 0.0.0.0 --port 8000
   ```

3. Endpoints:
   - `POST /auth/register` -> {"username","password","role":"student|teacher"}
   - `POST /auth/login` -> {"username","password"} returns access_token
   - `POST /courses` (teacher) -> create course
   - `GET /courses` -> list courses
   - `POST /sessions` (teacher) -> create session (returns session_id and qr_payload)
   - `GET /sessions/{id}/qr` -> get qr payload
   - `POST /attendance/batch` (student, Authorization: Bearer token) -> submit attendance

The server uses a local SQLite file `attendance.db` created automatically.
