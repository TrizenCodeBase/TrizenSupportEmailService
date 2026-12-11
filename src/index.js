import dotenv from 'dotenv';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import compression from 'compression';
import rateLimit from 'express-rate-limit';
import { createServer } from 'http';

// Import routes
import emailRoutes from './routes/email.js';
import supportEmailRoutes from './routes/supportEmail.js';
import healthRoutes from './routes/health.js';

// Load environment variables
dotenv.config();

const app = express();
const server = createServer(app);
const PORT = process.env.PORT || 3002;

// Security middleware
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      scriptSrc: ["'self'"],
      imgSrc: ["'self'", "data:", "https:"],
    },
  },
}));

// CORS configuration
const corsOptions = {
  origin: function (origin, callback) {
    const allowedOrigins = process.env.ALLOWED_ORIGINS?.split(',') || [
      'http://localhost:3000',
      'http://localhost:5000',
      'http://localhost:5001',
      'https://trizencareersbackend.llp.trizenventures.com',
      'https://trizencareersfrontend.llp.trizenventures.com',
      'https://careers.trizenventures.com'
    ];
    
    // Allow requests with no origin (mobile apps, curl, etc.)
    if (!origin) return callback(null, true);
    
    if (allowedOrigins.indexOf(origin) !== -1) {
      callback(null, true);
    } else {
      callback(new Error('Not allowed by CORS'));
    }
  },
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Origin', 'X-Requested-With', 'Content-Type', 'Accept', 'Authorization', 'X-API-Key', 'X-Campaign-ID'],
  credentials: true
};

app.use(cors(corsOptions));

// Rate limiting
const limiter = rateLimit({
  windowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS, 10) || 15 * 60 * 1000,
  max: parseInt(process.env.RATE_LIMIT_MAX_REQUESTS, 10) || 100,
  skip: req => req.path === '/api/support/send-custom' && Boolean(req.get('X-Campaign-ID')),
  handler: (req, res) => {
    const retryAfterSeconds = Math.ceil((parseInt(process.env.RATE_LIMIT_WINDOW_MS, 10) || 15 * 60 * 1000) / 1000);
    res.set('Retry-After', String(retryAfterSeconds));
    res.status(429).json({
      success: false,
      errorCode: 'API_RATE_LIMITED',
      error: 'Too many requests from this IP. Retry after the indicated delay.',
      campaignId: req.get('X-Campaign-ID') || null,
      retryAfterSeconds,
    });
  },
  standardHeaders: true,
  legacyHeaders: false,
});

const campaignSendWindowMs = parseInt(process.env.CAMPAIGN_RATE_LIMIT_WINDOW_MS, 10) || 1000;
const campaignSendLimiter = rateLimit({
  windowMs: campaignSendWindowMs,
  max: parseInt(process.env.CAMPAIGN_RATE_LIMIT_MAX_REQUESTS, 10) || 1,
  skip: req => !req.get('X-Campaign-ID'),
  handler: (req, res) => {
    const retryAfterSeconds = Math.ceil(campaignSendWindowMs / 1000);
    res.set('Retry-After', String(retryAfterSeconds));
    res.status(429).json({
      success: false,
      errorCode: 'CAMPAIGN_RATE_LIMITED',
      error: 'Campaign send rate limit reached. Retry after the indicated delay.',
      campaignId: req.get('X-Campaign-ID') || null,
      retryAfterSeconds,
    });
  },
  standardHeaders: true,
  legacyHeaders: false,
});

app.use(limiter);

// Compression middleware
app.use(compression());

// Logging middleware
if (process.env.NODE_ENV !== 'test') {
  app.use(morgan('combined'));
}

// Body parsing middleware
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// API Key middleware for service-to-service communication
const apiKeyMiddleware = (req, res, next) => {
  const apiKey = req.headers['x-api-key'];
  const authHeader = req.headers.authorization;
  
  // Skip API key check for health endpoint
  if (req.path === '/health' || req.path === '/api/health') {
    return next();
  }
  
  // Check for API key or Bearer token
  if (apiKey === process.env.API_KEY || (authHeader && authHeader.startsWith('Bearer '))) {
    return next();
  }
  
  return res.status(401).json({
    success: false,
    error: 'Unauthorized. Valid API key or Bearer token required.'
  });
};

// Apply API key middleware to all routes except health
app.use((req, res, next) => {
  if (req.path === '/health' || req.path === '/api/health') {
    return next();
  }
  return apiKeyMiddleware(req, res, next);
});

app.use('/api/support/send-custom', campaignSendLimiter);

// Routes
app.use('/api/email', emailRoutes);
app.use('/api/support', supportEmailRoutes);
app.use('/api', healthRoutes);
app.use('/', healthRoutes);

// Global error handler
app.use((err, req, res, next) => {
  console.error('Global error handler:', err);
  
  // CORS error
  if (err.message === 'Not allowed by CORS') {
    return res.status(403).json({
      success: false,
      error: 'CORS policy violation'
    });
  }
  
  // Default error
  res.status(500).json({
    success: false,
    error: process.env.NODE_ENV === 'production' 
      ? 'Internal server error' 
      : err.message
  });
});

// 404 handler
app.use('*', (req, res) => {
  res.status(404).json({
    success: false,
    error: 'Endpoint not found'
  });
});

// Graceful shutdown
process.on('SIGTERM', () => {
  console.log('SIGTERM received. Shutting down gracefully...');
  server.close(() => {
    console.log('Process terminated');
    process.exit(0);
  });
});

process.on('SIGINT', () => {
  console.log('SIGINT received. Shutting down gracefully...');
  server.close(() => {
    console.log('Process terminated');
    process.exit(0);
  });
});

// Start server
server.listen(PORT, () => {
  console.log(`🚀 Email Service running on port ${PORT}`);
  console.log(`📧 Environment: ${process.env.NODE_ENV || 'development'}`);
  console.log(`🔗 Health check: http://localhost:${PORT}/health`);
  console.log(`📚 API docs: http://localhost:${PORT}/api/health`);
});

export default app;
