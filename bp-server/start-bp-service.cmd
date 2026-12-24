@echo off
REM Keep this file inside bp-server. Use a shortcut instead of moving it.
REM USB setting only: change COM5 if Windows assigns the BP ESP32 another port.
set "VITALHUB_BP_SERIAL_PORT=COM5"
REM NETWORK CHANGE: keep 0.0.0.0; it listens on both Wi-Fi and Ethernet.
REM Do not put 0.0.0.0 in the browser URL. Use the laptop IPv4 from ipconfig.
set "VITALHUB_BP_WS_HOST=0.0.0.0"
REM Optional extra allowed browser origin: scheme + host + port, no page path.
REM server.cjs already accepts private IPv4 HTTP origins on port 5173.
REM For a different hostname or Vite port, edit the next line to match the
REM browser address, e.g. http://YOUR-LAPTOP-HOSTNAME:5174, then restart this file.
REM set "VITALHUB_BP_ALLOWED_ORIGINS=http://ui-host.local:5174"
call npm start
pause
