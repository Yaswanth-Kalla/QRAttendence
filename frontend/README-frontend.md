# Frontend (Vite + React) - QR Attendance Prototype v2

## Quick start

1. Install dependencies:
   ```
   cd frontend
   npm install
   ```

2. Run dev server:
   ```
   npm run dev
   ```

3. Visit `http://localhost:5173`

Flow:
- Register/login as teacher or student.
- Teacher: create course -> create session -> QR is generated (image) for students.
- Student: start camera scanner (click Start Scanning) and point to the QR to mark attendance.
- Offline: student marks while offline — entries are stored in IndexedDB and synced when online.
