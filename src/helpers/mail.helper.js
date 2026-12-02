import nodemailer from 'nodemailer';

let transporter;

// Se crea la primera vez que se necesita: las variables ya las cargó `node --env-file .env`.
const getTransporter = () => {
    transporter ??= nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT) || 587,
        secure: process.env.SMTP_SECURE === 'true',  // true solo para el puerto 465
        auth: {
            user: process.env.SMTP_USER,
            pass: process.env.SMTP_PASS
        }
    });

    return transporter;
};

/**
 * Envía un correo. Sin SMTP_HOST:
 *   - en producción (NODE_ENV=production) es un error de configuración y se lanza;
 *   - en desarrollo el correo NO sale de la máquina: se muestra en la consola del servidor
 *     (así la recuperación de contraseña se prueba con Bruno sin un servidor de correo).
 */
const sendMail = async ({ to, subject, text, html, attachments = [] }) => {
    if (!process.env.SMTP_HOST) {
        if (process.env.NODE_ENV === 'production') {
            throw new Error('SMTP_HOST no está definido: revisa tu archivo .env');
        }

        console.info(`\n[correo sin enviar: falta SMTP_HOST en .env]\nPara: ${to}\nAsunto: ${subject}\n\n${text}\n`);

        return { simulated: true };
    }

    return getTransporter().sendMail({
        // `||` y no `??`: una variable vacía en el .env también cae en SMTP_USER
        from: process.env.MAIL_FROM || process.env.SMTP_USER,
        to,
        subject,
        text,
        html,
        attachments
    });
};

// Los servicios llaman a mailer.send(): las pruebas lo sustituyen (mock.method) para leer el correo.
const mailer = { send: sendMail };

export { mailer };
