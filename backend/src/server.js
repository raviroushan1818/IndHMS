const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const cors = require('cors');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const { initDB } = require('./db');
const seed = require('./seed');
const config = require('./config');
const { addClient } = require('./utils/broadcast');
const { errorHandler } = require('./middleware/error');
const { verifyAccessToken } = require('./services/authService');

config.assertProductionSecrets();

const authRoutes = require('./routes/auth');
const platformRoutes = require('./routes/platform');
const hospitalAdminRoutes = require('./routes/hospitalAdmin');
const hospitalRoutes = require('./routes/hospital');
const patientsRoutes = require('./routes/patients');
const bedsRoutes = require('./routes/beds');
const dietsRoutes = require('./routes/diets');
const encountersRoutes = require('./routes/encounters');
const clinicalRoutes = require('./routes/clinical');
const labRoutes = require('./routes/lab');
const billingRoutes = require('./routes/billing');
const abdmRoutes = require('./routes/abdm');
const { router: abdmBridgeCallbacks } = require('./routes/abdmBridgeCallbacks');
const { router: mastersRoutes } = require('./routes/masters');
const appointmentsRoutes = require('./routes/appointments');
const schedulesRoutes = require('./routes/schedules');
const publicBookingRoutes = require('./routes/publicBooking');
const { startAppointmentJobs } = require('./jobs/appointmentJobs');
const visitsRoutes = require('./routes/visits');
const recordsRoutes = require('./routes/records');
const referralsRoutes = require('./routes/referrals');
const storeRoutes = require('./routes/store');
const { router: prescriptionRoutes, publicRouter: rxPublicRoutes } = require('./routes/prescriptions');
const { router: rxLayoutRoutes } = require('./routes/rxLayouts');
const aiRoutes = require('./routes/ai');
const otRoutes = require('./routes/ot');

const app = express();
app.set('trust proxy', 1);
app.use(helmet({ contentSecurityPolicy: false }));
app.use(
  cors({
    origin: [config.corsOrigin, 'http://localhost:3000', 'http://127.0.0.1:3000'],
    credentials: true,
  })
);
app.use(express.json({ limit: '2mb' }));
app.use(cookieParser());

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'indhms-api' });
});

// Public ABDM gateway callbacks (no auth — NHA calls these)
app.use('/api/abdm/callbacks', abdmBridgeCallbacks);
app.use('/api/v3', abdmBridgeCallbacks);
app.use('/v3', abdmBridgeCallbacks);
app.use('/api/hiecm', abdmBridgeCallbacks);
app.use('/callbacks', abdmBridgeCallbacks);
app.use('/api/v0.5', abdmBridgeCallbacks);
app.use('/v0.5', abdmBridgeCallbacks);

app.use('/api/auth', authRoutes);
app.use('/api/platform', platformRoutes);
app.use('/api/hospital-admin', hospitalAdminRoutes);
app.use('/api/hospital', hospitalRoutes);
app.use('/api/patients', patientsRoutes);
app.use('/api/beds', bedsRoutes);
app.use('/api/diets', dietsRoutes);
app.use('/api/encounters', encountersRoutes);
app.use('/api/appointments', appointmentsRoutes);
app.use('/api/schedules', schedulesRoutes);
app.use('/api/public/booking', publicBookingRoutes);
app.use('/api/visits', visitsRoutes);
app.use('/api/doctor', visitsRoutes);
app.use('/api/records', recordsRoutes);
app.use('/api/referrals', referralsRoutes);
app.use('/api/billing/bridge', require('./routes/billingBridge'));
app.use('/api/public/rx', rxPublicRoutes);
app.use('/api/rx', prescriptionRoutes);
app.use('/api/rx-layouts', rxLayoutRoutes);
app.use('/api/ai', aiRoutes);
app.use('/api/ot', otRoutes);
app.use('/api', clinicalRoutes);
app.use('/api/lab-orders', labRoutes);
app.get('/api/lab-orders-list', (req, res, next) => {
  req.url = '/';
  req.method = 'GET';
  return labRoutes.handle(req, res, next);
});
app.use('/api/billing', billingRoutes);
app.use('/api/abdm', abdmRoutes);
app.use('/api/masters', mastersRoutes);
app.use('/api/store', storeRoutes);
app.use(errorHandler);

const server = http.createServer(app);
const wss = new WebSocket.Server({ noServer: true });

server.on('upgrade', (request, socket, head) => {
  if (!request.url.startsWith('/ws')) {
    socket.destroy();
    return;
  }
  const url = new URL(request.url, 'http://localhost');
  const token = url.searchParams.get('token');
  try {
    const claims = token ? verifyAccessToken(token) : null;
    wss.handleUpgrade(request, socket, head, (ws) => {
      ws.tenantId = url.searchParams.get('tenantId') || claims?.tenant_id || null;
      ws.userId = claims?.sub || null;
      addClient(ws);
      wss.emit('connection', ws, request);
    });
  } catch {
    socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
    socket.destroy();
  }
});

const { storageBackend, gcsBucketName } = require('./utils/objectStorage');

async function startServer() {
  try {
    await initDB();
    await seed();
    startAppointmentJobs();
    server.listen(config.port, () => {
      const backend = storageBackend();
      const bucket = gcsBucketName();
      console.log(`IndHMS API running on port ${config.port}`);
      console.log(
        `File storage: ${backend}${backend === 'gcs' ? ` (bucket=${bucket || 'MISSING'})` : ''}`
      );
    });
  } catch (err) {
    console.error('Critical failure initiating Server:', err);
    process.exit(1);
  }
}

startServer();
