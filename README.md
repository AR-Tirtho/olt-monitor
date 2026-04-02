# OLT Monitor

A web-based dashboard for monitoring Optical Line Terminal (OLT) devices and their connected ONUs. It supports multi-vendor SNMP monitoring and integrates with MikroTik PPPoE sessions for correlation.

## Features

- **Dashboard**: Real-time monitoring of ONU optical power (Rx/Tx).
- **Multi-Vendor Support**: BDCOM, V-SOL, and generic OLTs.
- **MikroTik Integration**: Automatically find PPPoE interfaces and correlate them with physical ONU ports.
- **Docker Ready**: Easy deployment on any server using Docker and Docker Compose.
- **Device Management**: Add and manage OLTs and MikroTik routers through the UI.

## Local Setup

1. **Install Dependencies**:
   ```bash
   npm install
   ```

2. **Run the Application**:
   ```bash
   npm start
   ```
   The app will be available at `http://localhost:3000`.

## Docker Deployment (Manual)

To run the application using Docker, follow these steps:

1. **Build and Run**:
   ```bash
   docker-compose up -d --build
   ```

2. **Access**:
   The app will be available at `http://<your-server-ip>:3000`.

## GitHub Repository
[https://github.com/AR-Tirtho/olt-monitor](https://github.com/AR-Tirtho/olt-monitor)

---
*Created with the help of Antigravity.*
