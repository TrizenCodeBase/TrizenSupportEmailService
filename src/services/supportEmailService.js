import nodemailer from 'nodemailer';

let sharedTransporter;

// Create reusable transporter object using SMTP transport for support@trizenventures.com
const createTransporter = () => {
  if (sharedTransporter) {
    return sharedTransporter;
  }

  const emailConfig = {
    host: process.env.SMTP_HOST || 'smtp.gmail.com',
    port: parseInt(process.env.SMTP_PORT) || 587,
    secure: false, // true for 465, false for other ports
    auth: {
      user: process.env.SMTP_USER || 'support@trizenventures.com',
      pass: process.env.SMTP_PASS,
    },
    // Professional configurations
    pool: true,
    maxConnections: 1,
    maxMessages: 100,
    rateDelta: 1000, // 1 second
    rateLimit: 1,
  };

  // Add specific configurations for different providers
  if (process.env.SMTP_HOST?.includes('outlook') || process.env.SMTP_HOST?.includes('hotmail')) {
    emailConfig.requireTLS = true;
    emailConfig.tls = {
      ciphers: 'SSLv3'
    };
  }

  sharedTransporter = nodemailer.createTransport(emailConfig);
  return sharedTransporter;
};

const getPositiveInteger = (value, fallback) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : fallback;
};

const SEND_DELAY_MS = getPositiveInteger(process.env.EMAIL_SEND_DELAY_MS, 2000);
const MAX_SEND_RETRIES = getPositiveInteger(process.env.EMAIL_SEND_MAX_RETRIES, 3);
const BACKOFF_BASE_MS = getPositiveInteger(process.env.EMAIL_SEND_BACKOFF_BASE_MS, 1000);
const BACKOFF_MAX_MS = getPositiveInteger(process.env.EMAIL_SEND_BACKOFF_MAX_MS, 60000);

export const parseRetryAfterMs = (value, now = Date.now()) => {
  if (typeof value !== 'string' || !value.trim()) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const timestamp = Date.parse(value);
  return Number.isNaN(timestamp) ? null : Math.max(0, timestamp - now);
};

export const isRateLimitError = error => {
  const providerResponse = `${error.response || ''} ${error.message || ''}`;
  return error.statusCode === 429
    || error.status === 429
    || error.responseCode === 429
    || error.responseCode === 421
    || error.responseCode === 432
    || /\b429\b|too many requests|rate.?limit|4\.7\.0|432\s+4\.3\.2/i.test(providerResponse);
};

const getRetryDelayMs = (error, attempt) => {
  const retryAfter = error.retryAfter ?? error.retryAfterSeconds ?? error.headers?.['retry-after'];
  if (typeof retryAfter === 'number' && Number.isFinite(retryAfter) && retryAfter >= 0) {
    return retryAfter * 1000;
  }
  const parsedRetryAfter = parseRetryAfterMs(String(retryAfter || ''));
  if (parsedRetryAfter !== null) return parsedRetryAfter;
  const responseRetryAfter = String(error.response || '').match(/retry[- ]after\s*[:=]?\s*(\d+)/i);
  if (responseRetryAfter) return Number(responseRetryAfter[1]) * 1000;
  return Math.min(BACKOFF_BASE_MS * (2 ** attempt), BACKOFF_MAX_MS);
};

const getProviderStatus = info => {
  const status = String(info.response || '').match(/^(\d{3})\b/);
  return status ? Number(status[1]) : null;
};

const providerAccepted = (info, email) => Array.isArray(info.accepted)
  && info.accepted.some(accepted => String(accepted).toLowerCase() === email.toLowerCase());

const sendMailWithThrottleRetry = async (transporter, mailOptions, campaignId) => {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await transporter.sendMail(mailOptions);
    } catch (error) {
      if (!isRateLimitError(error)) {
        throw error;
      }

      const retryAfterMs = getRetryDelayMs(error, attempt);
      if (attempt >= MAX_SEND_RETRIES) {
        error.isRateLimited = true;
        error.retryCount = attempt;
        error.retryAfterSeconds = Math.ceil(retryAfterMs / 1000);
        throw error;
      }

      console.warn('Email provider rate limited a send; retrying', {
        campaignId,
        providerStatus: error.responseCode || error.statusCode || error.status || null,
        retryCount: attempt + 1,
        retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
      });
      await new Promise(resolve => setTimeout(resolve, retryAfterMs));
    }
  }
};

// Professional email templates for support emails
const getSupportEmailTemplate = (type, data) => {
  const baseStyle = `
    <style>
      .container { 
        max-width: 600px; 
        margin: 0 auto; 
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
        line-height: 1.6;
        color: #333;
      }
      .header { 
        background: linear-gradient(135deg, #1e40af 0%, #1e3a8a 100%);
        color: white; 
        padding: 30px 20px; 
        text-align: center;
        border-radius: 8px 8px 0 0;
      }
      .content { 
        padding: 40px 30px; 
        background-color: #ffffff;
        border: 1px solid #e5e7eb;
        border-top: none;
      }
      .button { 
        display: inline-block; 
        padding: 16px 32px; 
        background: linear-gradient(135deg, #1e40af 0%, #1e3a8a 100%);
        color: white; 
        text-decoration: none; 
        border-radius: 8px; 
        margin: 24px 0;
        font-weight: 600;
        box-shadow: 0 4px 12px rgba(30, 64, 175, 0.3);
      }
      .button:hover {
        background: linear-gradient(135deg, #1e3a8a 0%, #1e1b4b 100%);
      }
      .footer { 
        padding: 30px 20px; 
        text-align: center; 
        color: #6b7280; 
        font-size: 14px;
        background-color: #f9fafb;
        border-radius: 0 0 8px 8px;
      }
      .logo {
        font-size: 24px;
        font-weight: bold;
        margin-bottom: 8px;
      }
      .support-info {
        background-color: #eff6ff;
        border: 1px solid #3b82f6;
        border-radius: 6px;
        padding: 16px;
        margin: 20px 0;
        color: #1e40af;
      }
    </style>
  `;

  switch (type) {
    case 'support-response':
      return `
        <!DOCTYPE html>
        <html>
        <head>
          <meta charset="utf-8">
          <meta name="viewport" content="width=device-width, initial-scale=1.0">
          <title>Support Response - Trizen Ventures</title>
          ${baseStyle}
        </head>
        <body>
          <div class="container">
            <div class="header">
              <div class="logo">🚀 Trizen Ventures</div>
              <h1 style="margin: 0; font-size: 28px;">Support Response</h1>
            </div>
            <div class="content">
              <p style="font-size: 16px; margin-bottom: 24px;">Hello ${data.clientName || 'Valued Client'},</p>
              
              <p>Thank you for reaching out to our support team. We have received your inquiry and are here to help.</p>
              
              <div class="support-info">
                <strong>📋 Your Inquiry:</strong><br>
                ${data.inquiry || 'General support request'}
              </div>
              
              <div style="background-color: #f0f9ff; border: 1px solid #0ea5e9; border-radius: 6px; padding: 16px; margin: 20px 0;">
                <strong>💬 Our Response:</strong><br>
                ${data.response || 'We are currently reviewing your request and will provide a detailed response shortly.'}
              </div>
              
              ${data.actionRequired ? `
                <div style="background-color: #fef3c7; border: 1px solid #f59e0b; border-radius: 6px; padding: 16px; margin: 20px 0;">
                  <strong>⚡ Action Required:</strong><br>
                  ${data.actionRequired}
                </div>
              ` : ''}
              
              <p>If you have any additional questions or need further assistance, please don't hesitate to contact us.</p>
              
              <p style="margin-top: 32px;">
                Best regards,<br>
                <strong>Trizen Ventures Support Team</strong>
              </p>
            </div>
            <div class="footer">
              <p><strong>Trizen Ventures</strong></p>
              <p>Email: support@trizenventures.com</p>
              <p>Website: https://trizenventures.com</p>
              <p style="margin-top: 16px; font-size: 12px;">
                © ${new Date().getFullYear()} Trizen Ventures. All rights reserved.
              </p>
            </div>
          </div>
        </body>
        </html>
      `;
    
    case 'welcome':
      return `
        <!DOCTYPE html>
        <html>
        <head>
          <meta charset="utf-8">
          <meta name="viewport" content="width=device-width, initial-scale=1.0">
          <title>Welcome - Trizen Ventures</title>
          ${baseStyle}
        </head>
        <body>
          <div class="container">
            <div class="header">
              <div class="logo">🚀 Trizen Ventures</div>
              <h1 style="margin: 0; font-size: 28px;">Welcome to Trizen Ventures!</h1>
            </div>
            <div class="content">
              <p style="font-size: 16px; margin-bottom: 24px;">Hello ${data.clientName || 'Valued Client'},</p>
              
              <p>Welcome to Trizen Ventures! We're excited to have you on board.</p>
              
              <div style="background-color: #f0f9ff; border: 1px solid #0ea5e9; border-radius: 6px; padding: 16px; margin: 20px 0;">
                <strong>🎯 What's Next:</strong>
                <ul style="margin: 8px 0; padding-left: 20px;">
                  <li>Your account has been set up successfully</li>
                  <li>You can now access our services</li>
                  <li>Our support team is here to help you get started</li>
                </ul>
              </div>
              
              <p>If you have any questions or need assistance, please don't hesitate to contact our support team.</p>
              
              <p style="margin-top: 32px;">
                Best regards,<br>
                <strong>Trizen Ventures Team</strong>
              </p>
            </div>
            <div class="footer">
              <p><strong>Trizen Ventures</strong></p>
              <p>Email: support@trizenventures.com</p>
              <p>Website: https://trizenventures.com</p>
            </div>
          </div>
        </body>
        </html>
      `;
    
    case 'application-confirmation':
      return `
        <!DOCTYPE html>
        <html>
        <head>
          <meta charset="utf-8">
          <meta name="viewport" content="width=device-width, initial-scale=1.0">
          <title>Application Confirmation - Trizen Ventures</title>
          ${baseStyle}
          <style>
            .application-details {
              background-color: #f8fafc;
              border: 1px solid #e2e8f0;
              border-radius: 8px;
              padding: 20px;
              margin: 20px 0;
            }
            .next-steps {
              background-color: #f0f9ff;
              border: 1px solid #0ea5e9;
              border-radius: 8px;
              padding: 20px;
              margin: 20px 0;
            }
            .detail-row {
              display: flex;
              justify-content: space-between;
              padding: 8px 0;
              border-bottom: 1px solid #e5e7eb;
            }
            .detail-row:last-child {
              border-bottom: none;
            }
            .detail-label {
              font-weight: 600;
              color: #374151;
            }
            .detail-value {
              color: #6b7280;
            }
            .status-badge {
              background-color: #dbeafe;
              color: #1e40af;
              padding: 4px 12px;
              border-radius: 20px;
              font-size: 12px;
              font-weight: 600;
            }
            .step-item {
              margin: 8px 0;
              padding-left: 20px;
              position: relative;
            }
            .step-item::before {
              content: "•";
              color: #0ea5e9;
              font-weight: bold;
              position: absolute;
              left: 0;
            }
          </style>
        </head>
        <body>
          <div class="container">
            <div class="header">
              <div class="logo">🚀 Trizen Ventures</div>
              <h1 style="margin: 0; font-size: 28px;">Application Confirmed!</h1>
            </div>
            <div class="content">
              <p style="font-size: 16px; margin-bottom: 24px;">Hello ${data.applicantName || 'Applicant'},</p>
              
              <p style="font-size: 16px; margin-bottom: 24px;">
                Thank you for your interest in joining our team at <strong>Trizen Ventures</strong>! 
                We have successfully received your application for the position of <strong>"${data.jobTitle || 'Position'}"</strong> 
                (Job ID: ${data.jobId || 'N/A'}).
              </p>
              
              <div class="next-steps">
                <h3 style="margin: 0 0 16px 0; color: #0ea5e9; font-size: 18px;">📋 What happens next:</h3>
                <div class="step-item">Our HR team will review your application within 2-3 business days</div>
                <div class="step-item">If your profile matches our requirements, we'll contact you for the next steps</div>
                <div class="step-item">You may be invited for an interview or assessment</div>
                <div class="step-item">We'll keep you updated throughout the process</div>
              </div>
              
              <div class="application-details">
                <h3 style="margin: 0 0 16px 0; color: #374151; font-size: 18px;">📄 Application Details:</h3>
                <div class="detail-row">
                  <span class="detail-label">Position:</span>
                  <span class="detail-value">${data.jobTitle || 'N/A'}</span>
                </div>
                <div class="detail-row">
                  <span class="detail-label">Application ID:</span>
                  <span class="detail-value">${data.jobId || 'N/A'}</span>
                </div>
                <div class="detail-row">
                  <span class="detail-label">Applied on:</span>
                  <span class="detail-value">${data.appliedDate || new Date().toLocaleDateString()}</span>
                </div>
                <div class="detail-row">
                  <span class="detail-label">Status:</span>
                  <span class="status-badge">Under Review</span>
                </div>
              </div>
              
              <p style="margin: 24px 0;">
                If you have any questions about your application or the recruitment process, 
                please don't hesitate to contact us at 
                <a href="mailto:support@trizenventures.com" style="color: #1e40af; text-decoration: none;">
                  <strong>support@trizenventures.com</strong>
                </a>.
              </p>
              
              <p style="margin: 32px 0 24px 0; font-size: 16px;">
                We appreciate your interest in <strong>Trizen Ventures</strong> and look forward to potentially welcoming you to our team!
              </p>
              
              <p style="margin-top: 32px;">
                Best regards,<br>
                <strong>Trizen Ventures HR Team</strong>
              </p>
            </div>
            <div class="footer">
              <p><strong>Trizen Ventures</strong></p>
              <p>Email: support@trizenventures.com</p>
              <p>Website: https://trizenventures.com</p>
              <p style="margin-top: 16px; font-size: 12px; color: #9ca3af;">
                This is an automated confirmation email. Please do not reply to this email.<br>
                For support, contact us at support@trizenventures.com
              </p>
              <p style="margin-top: 16px; font-size: 12px;">
                © ${new Date().getFullYear()} Trizen Ventures. All rights reserved.
              </p>
            </div>
          </div>
        </body>
        </html>
      `;
    
    case 'custom':
      return `
        <!DOCTYPE html>
        <html>
        <head>
          <meta charset="utf-8">
          <meta name="viewport" content="width=device-width, initial-scale=1.0">
          <title>${data.subject || 'Message from Trizen Ventures'}</title>
          ${baseStyle}
        </head>
        <body>
          <div class="container">
            <div class="header">
              <div class="logo">🚀 Trizen Ventures</div>
              <h1 style="margin: 0; font-size: 28px;">${data.subject || 'Important Message'}</h1>
            </div>
            <div class="content">
              <p style="font-size: 16px; margin-bottom: 24px;">Hello ${data.clientName || 'Valued Client'},</p>
              
              ${data.message || data.content || 'This is an important message from Trizen Ventures.'}
              
              <p style="margin-top: 32px;">
                Best regards,<br>
                <strong>Trizen Ventures Team</strong>
              </p>
            </div>
            <div class="footer">
              <p><strong>Trizen Ventures</strong></p>
              <p>Email: support@trizenventures.com</p>
              <p>Website: https://trizenventures.com</p>
            </div>
          </div>
        </body>
        </html>
      `;
    
    case 'application-accepted':
      return `
        <!DOCTYPE html>
        <html>
        <head>
          <meta charset="utf-8">
          <meta name="viewport" content="width=device-width, initial-scale=1.0">
          <title>Application Accepted - Trizen Ventures</title>
          ${baseStyle}
          <style>
            .success-badge {
              background-color: #d1fae5;
              color: #065f46;
              padding: 8px 16px;
              border-radius: 20px;
              font-size: 14px;
              font-weight: 600;
              display: inline-block;
              margin: 16px 0;
            }
            .next-steps {
              background-color: #f0f9ff;
              border: 1px solid #0ea5e9;
              border-radius: 8px;
              padding: 20px;
              margin: 20px 0;
            }
            .step-item {
              margin: 12px 0;
              padding-left: 24px;
              position: relative;
            }
            .step-item::before {
              content: "✓";
              color: #0ea5e9;
              font-weight: bold;
              position: absolute;
              left: 0;
            }
          </style>
        </head>
        <body>
          <div class="container">
            <div class="header">
              <div class="logo">🚀 Trizen Ventures</div>
              <h1 style="margin: 0; font-size: 28px;">Congratulations! 🎉</h1>
            </div>
            <div class="content">
              <p style="font-size: 16px; margin-bottom: 24px;">Hello ${data.applicantName || 'Applicant'},</p>
              
              <p style="font-size: 18px; margin-bottom: 24px;">
                We are thrilled to inform you that your application for the position of 
                <strong>"${data.jobTitle || 'Position'}"</strong> (Job ID: ${data.jobId || 'N/A'}) 
                has been <strong>ACCEPTED</strong>!
              </p>
              
              <div class="success-badge">✓ Application Accepted</div>
              
              <div class="next-steps">
                <h3 style="margin: 0 0 16px 0; color: #0ea5e9; font-size: 18px;">📋 Next Steps:</h3>
                <div class="step-item">Our HR team will contact you within 2-3 business days to discuss the next steps</div>
                <div class="step-item">You will receive details about your onboarding process and start date</div>
                <div class="step-item">Please keep an eye on your email for further communication</div>
                <div class="step-item">Prepare any required documents as mentioned in the job posting</div>
              </div>
              
              <p style="margin: 24px 0;">
                We are excited to welcome you to the <strong>Trizen Ventures</strong> team! 
                Your skills and experience align perfectly with what we're looking for, and we believe 
                you will be a valuable addition to our organization.
              </p>
              
              <p style="margin: 24px 0;">
                If you have any questions or need clarification on anything, please don't hesitate to 
                contact us at 
                <a href="mailto:support@trizenventures.com" style="color: #1e40af; text-decoration: none;">
                  <strong>support@trizenventures.com</strong>
                </a>.
              </p>
              
              <p style="margin: 32px 0 24px 0; font-size: 16px;">
                Once again, congratulations on your acceptance! We look forward to working with you.
              </p>
              
              <p style="margin-top: 32px;">
                Best regards,<br>
                <strong>Trizen Ventures HR Team</strong>
              </p>
            </div>
            <div class="footer">
              <p><strong>Trizen Ventures</strong></p>
              <p>Email: support@trizenventures.com</p>
              <p>Website: https://trizenventures.com</p>
              <p style="margin-top: 16px; font-size: 12px; color: #9ca3af;">
                This is an automated email. Please do not reply to this email.<br>
                For support, contact us at support@trizenventures.com
              </p>
              <p style="margin-top: 16px; font-size: 12px;">
                © ${new Date().getFullYear()} Trizen Ventures. All rights reserved.
              </p>
            </div>
          </div>
        </body>
        </html>
      `;
    
    case 'application-rejected':
      return `
        <!DOCTYPE html>
        <html>
        <head>
          <meta charset="utf-8">
          <meta name="viewport" content="width=device-width, initial-scale=1.0">
          <title>Application Update - Trizen Ventures</title>
          ${baseStyle}
          <style>
            .feedback-section {
              background-color: #fef3c7;
              border: 1px solid #f59e0b;
              border-radius: 8px;
              padding: 20px;
              margin: 20px 0;
            }
            .encouragement {
              background-color: #f0f9ff;
              border: 1px solid #0ea5e9;
              border-radius: 8px;
              padding: 20px;
              margin: 20px 0;
            }
          </style>
        </head>
        <body>
          <div class="container">
            <div class="header">
              <div class="logo">🚀 Trizen Ventures</div>
              <h1 style="margin: 0; font-size: 28px;">Application Update</h1>
            </div>
            <div class="content">
              <p style="font-size: 16px; margin-bottom: 24px;">Hello ${data.applicantName || 'Applicant'},</p>
              
              <p style="font-size: 16px; margin-bottom: 24px;">
                Thank you for your interest in joining <strong>Trizen Ventures</strong> and for taking the time 
                to apply for the position of <strong>"${data.jobTitle || 'Position'}"</strong> 
                (Job ID: ${data.jobId || 'N/A'}).
              </p>
              
              <p style="font-size: 16px; margin-bottom: 24px;">
                After careful consideration of all applications, we regret to inform you that we have decided 
                to move forward with other candidates whose qualifications more closely match our current needs 
                for this position.
              </p>
              
              <div class="feedback-section">
                <h3 style="margin: 0 0 12px 0; color: #92400e; font-size: 16px;">💡 We Appreciate Your Interest</h3>
                <p style="margin: 0; color: #78350f;">
                  This decision was not an easy one, and we want you to know that we genuinely appreciate 
                  the time and effort you invested in your application. We received many qualified applications, 
                  and the selection process was highly competitive.
                </p>
              </div>
              
              <div class="encouragement">
                <h3 style="margin: 0 0 12px 0; color: #0ea5e9; font-size: 16px;">🌟 Keep Growing</h3>
                <p style="margin: 0; color: #1e40af;">
                  We encourage you to continue developing your skills and to keep an eye on our career page 
                  for future opportunities that may be a better fit. We believe that the right opportunity 
                  is out there for you, and we wish you the very best in your career journey.
                </p>
              </div>
              
              <p style="margin: 24px 0;">
                If you have any questions about this decision or would like feedback on your application, 
                please feel free to reach out to us at 
                <a href="mailto:support@trizenventures.com" style="color: #1e40af; text-decoration: none;">
                  <strong>support@trizenventures.com</strong>
                </a>.
              </p>
              
              <p style="margin: 32px 0 24px 0;">
                Thank you again for your interest in <strong>Trizen Ventures</strong>. We wish you all the best 
                in your future endeavors.
              </p>
              
              <p style="margin-top: 32px;">
                Best regards,<br>
                <strong>Trizen Ventures HR Team</strong>
              </p>
            </div>
            <div class="footer">
              <p><strong>Trizen Ventures</strong></p>
              <p>Email: support@trizenventures.com</p>
              <p>Website: https://trizenventures.com</p>
              <p style="margin-top: 16px; font-size: 12px; color: #9ca3af;">
                This is an automated email. Please do not reply to this email.<br>
                For support, contact us at support@trizenventures.com
              </p>
              <p style="margin-top: 16px; font-size: 12px;">
                © ${new Date().getFullYear()} Trizen Ventures. All rights reserved.
              </p>
            </div>
          </div>
        </body>
        </html>
      `;
    
    default:
      return '';
  }
};

// Send application confirmation email
export const sendApplicationConfirmationEmail = async (applicantEmail, applicantName, jobTitle, jobId, appliedDate = null) => {
  try {
    const transporter = createTransporter();
    
    const mailOptions = {
      from: {
        name: 'Trizen Ventures HR',
        address: 'support@trizenventures.com'
      },
      to: applicantEmail,
      subject: `Application Confirmed - ${jobTitle} | Trizen Ventures`,
      html: getSupportEmailTemplate('application-confirmation', {
        applicantName,
        jobTitle,
        jobId,
        appliedDate: appliedDate || new Date().toLocaleDateString()
      }),
      text: `
Application Confirmation - Trizen Ventures

Hello ${applicantName || 'Applicant'},

Thank you for your interest in joining our team at Trizen Ventures! 
We have successfully received your application for the position of "${jobTitle}" (Job ID: ${jobId}).

What happens next:
• Our HR team will review your application within 2-3 business days
• If your profile matches our requirements, we'll contact you for the next steps
• You may be invited for an interview or assessment
• We'll keep you updated throughout the process

Application Details:
• Position: ${jobTitle}
• Application ID: ${jobId}
• Applied on: ${appliedDate || new Date().toLocaleDateString()}
• Status: Under Review

If you have any questions about your application or the recruitment process, please don't hesitate to contact us at support@trizenventures.com.

We appreciate your interest in Trizen Ventures and look forward to potentially welcoming you to our team!

Best regards,
Trizen Ventures HR Team

---
This is an automated confirmation email. Please do not reply to this email.
For support, contact us at support@trizenventures.com
      `,
      headers: {
        'X-Mailer': 'Trizen Ventures Application System',
        'X-Priority': '3',
      }
    };

    const info = await transporter.sendMail(mailOptions);
    console.log(`✅ Application confirmation email sent successfully to ${applicantEmail}`);
    console.log('Message ID:', info.messageId);
    
    return { 
      success: true, 
      messageId: info.messageId,
      timestamp: new Date().toISOString()
    };
  } catch (error) {
    console.error('❌ Error sending application confirmation email:', error);
    
    if (error.code === 'EAUTH') {
      console.error('Authentication failed. Check SMTP credentials.');
    } else if (error.code === 'ECONNECTION') {
      console.error('Connection failed. Check SMTP host and port.');
    }
    
    throw new Error(`Failed to send application confirmation email: ${error.message}`);
  }
};

// Send application acceptance email
export const sendApplicationAcceptanceEmail = async (applicantEmail, applicantName, jobTitle, jobId) => {
  try {
    const transporter = createTransporter();
    
    const mailOptions = {
      from: {
        name: 'Trizen Ventures HR',
        address: 'support@trizenventures.com'
      },
      to: applicantEmail,
      subject: `Congratulations! Application Accepted - ${jobTitle} | Trizen Ventures`,
      html: getSupportEmailTemplate('application-accepted', {
        applicantName,
        jobTitle,
        jobId
      }),
      text: `
Congratulations! Application Accepted - Trizen Ventures

Hello ${applicantName || 'Applicant'},

We are thrilled to inform you that your application for the position of "${jobTitle}" (Job ID: ${jobId}) has been ACCEPTED!

Next Steps:
• Our HR team will contact you within 2-3 business days to discuss the next steps
• You will receive details about your onboarding process and start date
• Please keep an eye on your email for further communication
• Prepare any required documents as mentioned in the job posting

We are excited to welcome you to the Trizen Ventures team! Your skills and experience align perfectly with what we're looking for, and we believe you will be a valuable addition to our organization.

If you have any questions or need clarification on anything, please don't hesitate to contact us at support@trizenventures.com.

Once again, congratulations on your acceptance! We look forward to working with you.

Best regards,
Trizen Ventures HR Team

---
This is an automated email. Please do not reply to this email.
For support, contact us at support@trizenventures.com
      `,
      headers: {
        'X-Mailer': 'Trizen Ventures Application System',
        'X-Priority': '1', // High priority for acceptance emails
      }
    };

    const info = await transporter.sendMail(mailOptions);
    console.log(`✅ Application acceptance email sent successfully to ${applicantEmail}`);
    console.log('Message ID:', info.messageId);
    
    return { 
      success: true, 
      messageId: info.messageId,
      timestamp: new Date().toISOString()
    };
  } catch (error) {
    console.error('❌ Error sending application acceptance email:', error);
    
    if (error.code === 'EAUTH') {
      console.error('Authentication failed. Check SMTP credentials.');
    } else if (error.code === 'ECONNECTION') {
      console.error('Connection failed. Check SMTP host and port.');
    }
    
    throw new Error(`Failed to send application acceptance email: ${error.message}`);
  }
};

// Send application rejection email
export const sendApplicationRejectionEmail = async (applicantEmail, applicantName, jobTitle, jobId) => {
  try {
    const transporter = createTransporter();
    
    const mailOptions = {
      from: {
        name: 'Trizen Ventures HR',
        address: 'support@trizenventures.com'
      },
      to: applicantEmail,
      subject: `Application Update - ${jobTitle} | Trizen Ventures`,
      html: getSupportEmailTemplate('application-rejected', {
        applicantName,
        jobTitle,
        jobId
      }),
      text: `
Application Update - Trizen Ventures

Hello ${applicantName || 'Applicant'},

Thank you for your interest in joining Trizen Ventures and for taking the time to apply for the position of "${jobTitle}" (Job ID: ${jobId}).

After careful consideration of all applications, we regret to inform you that we have decided to move forward with other candidates whose qualifications more closely match our current needs for this position.

This decision was not an easy one, and we want you to know that we genuinely appreciate the time and effort you invested in your application. We received many qualified applications, and the selection process was highly competitive.

We encourage you to continue developing your skills and to keep an eye on our career page for future opportunities that may be a better fit. We believe that the right opportunity is out there for you, and we wish you the very best in your career journey.

If you have any questions about this decision or would like feedback on your application, please feel free to reach out to us at support@trizenventures.com.

Thank you again for your interest in Trizen Ventures. We wish you all the best in your future endeavors.

Best regards,
Trizen Ventures HR Team

---
This is an automated email. Please do not reply to this email.
For support, contact us at support@trizenventures.com
      `,
      headers: {
        'X-Mailer': 'Trizen Ventures Application System',
        'X-Priority': '3',
      }
    };

    const info = await transporter.sendMail(mailOptions);
    console.log(`✅ Application rejection email sent successfully to ${applicantEmail}`);
    console.log('Message ID:', info.messageId);
    
    return { 
      success: true, 
      messageId: info.messageId,
      timestamp: new Date().toISOString()
    };
  } catch (error) {
    console.error('❌ Error sending application rejection email:', error);
    
    if (error.code === 'EAUTH') {
      console.error('Authentication failed. Check SMTP credentials.');
    } else if (error.code === 'ECONNECTION') {
      console.error('Connection failed. Check SMTP host and port.');
    }
    
    throw new Error(`Failed to send application rejection email: ${error.message}`);
  }
};

// Send support response email
export const sendSupportResponseEmail = async (clientEmail, clientName, inquiry, response, actionRequired = null) => {
  try {
    const transporter = createTransporter();
    
    const mailOptions = {
      from: {
        name: 'Trizen Ventures Support',
        address: 'support@trizenventures.com'
      },
      to: clientEmail,
      subject: 'Re: Your Support Request - Trizen Ventures',
      html: getSupportEmailTemplate('support-response', {
        clientName,
        inquiry,
        response,
        actionRequired
      }),
      text: `
Support Response - Trizen Ventures

Hello ${clientName || 'Valued Client'},

Thank you for reaching out to our support team.

Your Inquiry: ${inquiry || 'General support request'}

Our Response: ${response || 'We are currently reviewing your request and will provide a detailed response shortly.'}

${actionRequired ? `Action Required: ${actionRequired}` : ''}

If you have any additional questions or need further assistance, please don't hesitate to contact us.

Best regards,
Trizen Ventures Support Team

Email: support@trizenventures.com
Website: https://trizenventures.com
      `,
      headers: {
        'X-Mailer': 'Trizen Ventures Support System',
        'X-Priority': '3',
      }
    };

    const info = await transporter.sendMail(mailOptions);
    console.log(`✅ Support response email sent successfully to ${clientEmail}`);
    console.log('Message ID:', info.messageId);
    
    return { 
      success: true, 
      messageId: info.messageId,
      timestamp: new Date().toISOString()
    };
  } catch (error) {
    console.error('❌ Error sending support response email:', error);
    
    if (error.code === 'EAUTH') {
      console.error('Authentication failed. Check SMTP credentials.');
    } else if (error.code === 'ECONNECTION') {
      console.error('Connection failed. Check SMTP host and port.');
    }
    
    throw new Error(`Failed to send support response email: ${error.message}`);
  }
};

// Send welcome email to new clients
export const sendWelcomeEmail = async (clientEmail, clientName) => {
  try {
    const transporter = createTransporter();
    
    const mailOptions = {
      from: {
        name: 'Trizen Ventures',
        address: 'support@trizenventures.com'
      },
      to: clientEmail,
      subject: 'Welcome to Trizen Ventures! 🚀',
      html: getSupportEmailTemplate('welcome', { clientName }),
      text: `
Welcome to Trizen Ventures!

Hello ${clientName || 'Valued Client'},

Welcome to Trizen Ventures! We're excited to have you on board.

What's Next:
- Your account has been set up successfully
- You can now access our services
- Our support team is here to help you get started

If you have any questions or need assistance, please don't hesitate to contact our support team.

Best regards,
Trizen Ventures Team

Email: support@trizenventures.com
Website: https://trizenventures.com
      `
    };

    const info = await transporter.sendMail(mailOptions);
    console.log(`✅ Welcome email sent successfully to ${clientEmail}`);
    
    return { 
      success: true, 
      messageId: info.messageId,
      timestamp: new Date().toISOString()
    };
  } catch (error) {
    console.error('❌ Error sending welcome email:', error);
    throw new Error(`Failed to send welcome email: ${error.message}`);
  }
};

// Send custom email to clients
export const sendCustomEmail = async (
  clientEmail,
  clientName,
  subject,
  message,
  isHtml = false,
  attachments = [],
  campaignId,
) => {
  try {
    const transporter = createTransporter();
    const personalizedMessage = message.replace(/\[Name\]/g, clientName);
    const htmlLogo = attachments.find(attachment => attachment.cid === 'company-logo');

    const mailOptions = {
      from: {
        name: 'Trizen Ventures',
        address: 'support@trizenventures.com'
      },
      to: clientEmail,
      subject: subject,
      text: isHtml
        ? personalizedMessage.replace(/<[^>]*>/g, '')
        : personalizedMessage,
      headers: {
        'X-Mailer': 'Trizen Ventures Support System',
        'X-Priority': '3',
      }
    };

    if (isHtml) {
      const logoHtml = htmlLogo
        ? `<img src="cid:${htmlLogo.cid}" alt="Company logo">`
        : '';
      mailOptions.html = `${logoHtml}${personalizedMessage}`;
    }

    if (attachments.length > 0) {
      mailOptions.attachments = attachments.map(attachment => {
        const mailAttachment = {
          filename: attachment.filename,
          content: attachment.content,
          encoding: attachment.encoding,
          contentType: attachment.contentType
        };

        if (attachment.cid) {
          mailAttachment.cid = attachment.cid;
        }

        return mailAttachment;
      });
    }

    const info = await sendMailWithThrottleRetry(transporter, mailOptions, campaignId);
    if (!providerAccepted(info, clientEmail)) {
      throw new Error('SMTP server did not confirm acceptance for this recipient.');
    }
    console.info('Custom email accepted by provider', {
      campaignId,
      providerStatus: getProviderStatus(info),
    });
    
    return { 
      success: true, 
      messageId: info.messageId,
      providerStatus: getProviderStatus(info),
      timestamp: new Date().toISOString()
    };
  } catch (error) {
    console.error('Custom email send failed', {
      campaignId,
      providerStatus: error.responseCode || error.statusCode || error.status || null,
      errorCode: error.code || null,
      retryCount: error.retryCount || 0,
    });
    throw error;
  }
};

// Send bulk emails to multiple clients with optional attachments
export const sendBulkEmails = async (
  clients,
  subject,
  message,
  isHtml = false,
  attachments = [],
  campaignId,
) => {
  try {
    const transporter = createTransporter();
    const results = [];
    
    for (let index = 0; index < clients.length; index += 1) {
      const client = clients[index];
      try {
        const personalizedMessage = message.replace(/\[Name\]/g, client.name);
        const mailOptions = {
          from: {
            name: 'Trizen Ventures',
            address: 'support@trizenventures.com'
          },
          to: client.email,
          subject: subject,
          text: isHtml
            ? personalizedMessage.replace(/<[^>]*>/g, '')
            : personalizedMessage,
          headers: {
            'X-Mailer': 'Trizen Ventures Support System',
            'X-Priority': '3',
          }
        };

        if (isHtml) {
          mailOptions.html = personalizedMessage;
        }

        // Add attachments if provided
        if (attachments && attachments.length > 0) {
          mailOptions.attachments = attachments.map(attachment => {
            if (typeof attachment === 'string') {
              // If attachment is a file path
              return {
                filename: attachment.split('/').pop() || 'attachment.pdf',
                path: attachment
              };
            } else if (attachment.content) {
              // If attachment is base64 content
              const attachmentObj = {
                filename: attachment.filename || 'attachment.pdf',
                content: attachment.content,
                encoding: attachment.encoding || 'base64',
                contentType: attachment.contentType || 'application/pdf'
              };
              
              // Add CID for embedded images
              if (attachment.cid) {
                attachmentObj.cid = attachment.cid;
              }
              
              return attachmentObj;
            } else if (attachment.path) {
              // If attachment has path property
              const attachmentObj = {
                filename: attachment.filename || attachment.path.split('/').pop() || 'attachment.pdf',
                path: attachment.path
              };
              
              // Add CID for embedded images
              if (attachment.cid) {
                attachmentObj.cid = attachment.cid;
              }
              
              return attachmentObj;
            }
            return attachment;
          });
        }

        const info = await sendMailWithThrottleRetry(transporter, mailOptions, campaignId);
        if (!providerAccepted(info, client.email)) {
          throw new Error('SMTP server did not confirm acceptance for this recipient.');
        }
        results.push({
          email: client.email,
          success: true,
          status: 'sent',
          messageId: info.messageId,
          providerStatus: getProviderStatus(info),
        });
      } catch (error) {
        const rateLimited = Boolean(error.isRateLimited) || isRateLimitError(error);
        console.error('Bulk email recipient send failed', {
          campaignId,
          providerStatus: error.responseCode || error.statusCode || error.status || null,
          errorCode: error.code || null,
          retryCount: error.retryCount || 0,
        });
        results.push({
          email: client.email,
          success: false,
          status: rateLimited ? 'pending' : 'failed',
          error: rateLimited ? 'Provider rate limit reached; recipient is pending retry.' : error.message,
          ...(rateLimited ? {
            retryAfterSeconds: error.retryAfterSeconds || Math.ceil(
              Math.min(BACKOFF_BASE_MS * (2 ** MAX_SEND_RETRIES), BACKOFF_MAX_MS) / 1000,
            ),
            providerStatus: error.responseCode || error.statusCode || error.status || 429,
            retryCount: error.retryCount || 0,
          } : {}),
        });

        if (rateLimited) {
          for (const pendingClient of clients.slice(index + 1)) {
            results.push({
              email: pendingClient.email,
              success: false,
              status: 'pending',
              error: 'Not attempted because the provider is rate limiting.',
            });
          }
          break;
        }
      }

      if (index < clients.length - 1) {
        await new Promise(resolve => setTimeout(resolve, SEND_DELAY_MS));
      }
    }

    const rateLimited = results.some(result => result.status === 'pending');
    return {
      success: !rateLimited,
      rateLimited,
      campaignId,
      results,
      totalSent: results.filter(r => r.success).length,
      totalFailed: results.filter(r => r.status === 'failed').length,
      totalPending: results.filter(r => r.status === 'pending').length,
      retryAfterSeconds: results.find(r => r.retryAfterSeconds)?.retryAfterSeconds || null,
      retryCount: results.find(r => r.retryCount)?.retryCount || 0,
      timestamp: new Date().toISOString()
    };
  } catch (error) {
    console.error('Bulk email campaign failed before completion', {
      campaignId,
      providerStatus: error.responseCode || error.statusCode || error.status || null,
      errorCode: error.code || null,
    });
    throw new Error(`Failed to send bulk emails: ${error.message}`);
  }
};

// Test email configuration
export const testEmailConfig = async () => {
  try {
    const transporter = createTransporter();
    
    // Verify connection
    await transporter.verify();
    
    console.log('✅ Support email configuration test passed');
    return { 
      success: true, 
      message: 'Support email configuration is valid and ready to send emails',
      timestamp: new Date().toISOString()
    };
  } catch (error) {
    console.error('❌ Support email configuration test failed:', error);
    
    let errorDetails = 'Unknown error';
    if (error.code === 'EAUTH') {
      errorDetails = 'Authentication failed. Check your email and app password.';
    } else if (error.code === 'ECONNECTION') {
      errorDetails = 'Connection failed. Check SMTP host and port settings.';
    } else if (error.code === 'ETIMEDOUT') {
      errorDetails = 'Connection timeout. Check your internet connection and firewall settings.';
    }
    
    return { 
      success: false, 
      error: error.message,
      details: errorDetails,
      timestamp: new Date().toISOString()
    };
  }
};

export default {
  sendApplicationConfirmationEmail,
  sendApplicationAcceptanceEmail,
  sendApplicationRejectionEmail,
  sendSupportResponseEmail,
  sendWelcomeEmail,
  sendCustomEmail,
  sendBulkEmails,
  testEmailConfig
};
