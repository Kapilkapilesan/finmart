const nodemailer = require('nodemailer');

/**
 * Send an email
 * @param {string} to - Recipient email
 * @param {string} subject - Email subject
 * @param {string} text - Plain text body
 * @param {string} html - HTML body
 */
const sendEmail = async (to, subject, text, html) => {
    let transporter;
    let usingTestAccount = false;

    // 1. Check if user provided real credentials (and ignore placeholders)
    const emailUser = process.env.EMAIL_USER;
    const emailPass = process.env.EMAIL_PASS;

    const isPlaceholder = (emailUser && emailUser.includes('customer-business')) || 
                        (emailPass && emailPass.includes('business-app-password'));

    console.log(`📧 Mail Service: EMAIL_USER=${emailUser ? emailUser.substring(0, 5) + '***' : 'NOT SET'}, EMAIL_PASS=${emailPass ? '****SET****' : 'NOT SET'}`);

    if (emailUser && emailPass && !isPlaceholder) {
        console.log(`📧 Using Gmail SMTP for: ${emailUser}`);
        transporter = nodemailer.createTransport({
            host: 'smtp.gmail.com',
            port: 465,
            secure: true,
            auth: {
                user: emailUser,
                pass: emailPass,
            },
        });

        // Verify connection before sending
        try {
            await transporter.verify();
            console.log('✅ Gmail SMTP connection verified successfully');
        } catch (verifyError) {
            console.error('❌ Gmail SMTP verification FAILED:', verifyError.message);
            console.error('   → Check if EMAIL_USER and EMAIL_PASS (App Password) are correct.');
            console.error('   → Make sure 2-Step Verification is ON and you are using an App Password, not your account password.');
            throw new Error(`SMTP verification failed: ${verifyError.message}`);
        }
    } else {
        // 2. DEVELOPMENT MODE: Auto-generate a test account using Ethereal
        console.warn('⚠️ No real email credentials found. Using Ethereal test account (emails will NOT arrive in real inboxes!)');
        usingTestAccount = true;
        const testAccount = await nodemailer.createTestAccount();
        transporter = nodemailer.createTransport({
            host: "smtp.ethereal.email",
            port: 587,
            secure: false, 
            auth: {
                user: testAccount.user,
                pass: testAccount.pass,
            },
        });
    }

    try {
        const mailOptions = {
            from: `"BranchPulse Admin" <${emailUser || 'test@freshmart.com'}>`,
            to,
            subject,
            text,
            html,
        };

        console.log(`📧 Sending email to: ${to} | Subject: ${subject}`);
        const info = await transporter.sendMail(mailOptions);
        
        if (usingTestAccount) {
            const previewUrl = nodemailer.getTestMessageUrl(info);
            console.log('----------------------------------------------------');
            console.log('📧 TEST EMAIL SENT (NOT a real email!)');
            console.log('Preview URL: ' + previewUrl);
            console.log('----------------------------------------------------');
            // Throw so the caller knows it wasn't a real delivery
            throw new Error(`Email sent to Ethereal test account only (no real credentials configured). Preview: ${previewUrl}`);
        } else {
            console.log(`✅ Real email sent successfully: ${info.messageId}`);
            console.log(`   → Accepted by: ${JSON.stringify(info.accepted)}`);
            console.log(`   → Rejected by: ${JSON.stringify(info.rejected)}`);
        }
        
        return info;
    } catch (error) {
        console.error('❌ Mail Service Error:', error.message);
        throw error;
    }
};

module.exports = { sendEmail };

