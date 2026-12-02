import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { brand } from '../config/brand.config.js';

const assetsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../assets');

/**
 * TEXTOS del correo de recuperación de contraseña: se editan aquí.
 */
const content = {
    subject: 'Restablece tu contraseña · Corralejo Fast Food',
    preheader: 'Usa este enlace para crear una nueva contraseña.',  // Texto de vista previa en la bandeja
    greeting: (name) => `Hola ${name}, ¿querías restablecer tu contraseña?`,
    body: 'Alguien (esperamos que tú) nos pidió restablecer la contraseña de tu cuenta en Corralejo Fast Food. Haz clic en el botón para crear una nueva. Si no fuiste tú, puedes ignorar este mensaje: tu contraseña no cambiará.',
    button: 'Restablecer mi contraseña',
    expiry: (minutes) => `Este enlace vence en ${minutes} minutos y solo puede usarse una vez.`,
    footer: 'Este es un mensaje automático, por favor no respondas a este correo.'
};

// Evita que un nombre con símbolos como < o " rompa el HTML del correo.
const escapeHtml = (value = '') =>
    String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');

/**
 * Devuelve { subject, text, html, attachments }, listo para mailer.send().
 * Las imágenes viajan por URL pública (EMAIL_ASSETS_URL) o adjuntas (cid). Una imagen que no
 * está en src/assets se omite: el correo nunca falla por un logo que falta.
 */
const passwordResetEmail = ({ name, resetLink, expiresMinutes = 15 }) => {
    const { colors, fontFamily, logo, footerIcon } = brand;
    const assetsUrl = process.env.EMAIL_ASSETS_URL?.replace(/\/$/, '');

    const available = (image) => Boolean(assetsUrl) || existsSync(path.join(assetsDir, image.file));
    const imageSrc = (image) => (assetsUrl ? `${assetsUrl}/${image.file}` : `cid:${image.cid}`);

    const attachments = assetsUrl
        ? []
        : [ logo, footerIcon ].filter(available).map((image) => ({
            filename: image.file,
            path: path.join(assetsDir, image.file),
            cid: image.cid
        }));

    const safeLink = escapeHtml(resetLink);

    const header = available(logo)
        ? `<img src="${imageSrc(logo)}" alt="${escapeHtml(brand.name)}" width="${logo.width}" style="display:block; width:${logo.width}px; max-width:100%; height:auto; border:0;">`
        : `<p style="margin:0; font-family:${fontFamily}; font-size:24px; font-weight:700; color:${colors.dark};">${escapeHtml(brand.name)}</p>`;

    const footerImage = available(footerIcon)
        ? `<img src="${imageSrc(footerIcon)}" alt="" width="${footerIcon.width}" style="display:block; width:${footerIcon.width}px; height:auto; border:0; margin:0 auto 10px;">`
        : '';

    const html = `<!DOCTYPE html>
<html lang="es">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${escapeHtml(content.subject)}</title>
</head>
<body style="margin:0; padding:0; background-color:${colors.pageBg};">
    <!-- Texto de vista previa (se ve en la bandeja, no dentro del correo) -->
    <div style="display:none; max-height:0; overflow:hidden; opacity:0; color:${colors.pageBg};">
        ${escapeHtml(content.preheader)}
    </div>

    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${colors.pageBg}" style="background-color:${colors.pageBg};">
        <tr>
            <td align="center" style="padding:32px 12px;">

                <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%; max-width:600px; border-radius:10px; overflow:hidden;">

                    <!-- Franja naranja superior -->
                    <tr>
                        <td height="8" bgcolor="${colors.primary}" style="background-color:${colors.primary}; font-size:0; line-height:0;">&nbsp;</td>
                    </tr>

                    <!-- Encabezado con el logo (fondo crema igual al del logo para que se funda) -->
                    <tr>
                        <td align="center" bgcolor="${colors.cream}" style="background-color:${colors.cream}; padding:28px 24px 20px;">
                            ${header}
                        </td>
                    </tr>

                    <!-- Cuerpo -->
                    <tr>
                        <td bgcolor="${colors.cardBg}" style="background-color:${colors.cardBg}; padding:40px 40px 12px; font-family:${fontFamily}; color:${colors.text};">
                            <h1 style="margin:0 0 20px; font-size:22px; line-height:30px; font-weight:700; text-align:center; color:${colors.dark};">
                                ${escapeHtml(content.greeting(name))}
                            </h1>
                            <p style="margin:0; font-size:16px; line-height:26px; color:${colors.text};">
                                ${escapeHtml(content.body)}
                            </p>
                        </td>
                    </tr>

                    <!-- Botón -->
                    <tr>
                        <td align="center" bgcolor="${colors.cardBg}" style="background-color:${colors.cardBg}; padding:28px 40px 12px;">
                            <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                                <tr>
                                    <td align="center" bgcolor="${colors.primary}" style="background-color:${colors.primary}; border-radius:6px;">
                                        <a href="${safeLink}" target="_blank"
                                           style="display:inline-block; padding:16px 36px; font-family:${fontFamily}; font-size:16px; font-weight:700; color:${colors.buttonText}; text-decoration:none; border-radius:6px;">
                                            ${escapeHtml(content.button)}
                                        </a>
                                    </td>
                                </tr>
                            </table>
                        </td>
                    </tr>

                    <!-- Nota: vencimiento -->
                    <tr>
                        <td bgcolor="${colors.cardBg}" style="background-color:${colors.cardBg}; padding:20px 40px 36px; font-family:${fontFamily};">
                            <p style="margin:0; font-size:14px; line-height:22px; text-align:center; color:${colors.muted};">
                                ${escapeHtml(content.expiry(expiresMinutes))}
                            </p>
                        </td>
                    </tr>

                    <!-- Pie negro con la llama -->
                    <tr>
                        <td align="center" bgcolor="${colors.dark}" style="background-color:${colors.dark}; padding:24px 24px 28px; font-family:${fontFamily};">
                            ${footerImage}
                            <p style="margin:0 0 6px; font-size:14px; font-weight:700; letter-spacing:2px; text-transform:uppercase; color:#FFFFFF;">
                                ${escapeHtml(brand.name)}
                            </p>
                            <p style="margin:0; font-size:12px; line-height:18px; color:#B9B0A6;">
                                ${escapeHtml(content.footer)}
                            </p>
                        </td>
                    </tr>

                </table>

            </td>
        </tr>
    </table>
</body>
</html>`;

    // Versión en texto plano: la usan clientes que no muestran HTML y mejora la entregabilidad.
    const text = [
        content.greeting(name),
        '',
        content.body,
        '',
        `${content.button}: ${resetLink}`,
        '',
        content.expiry(expiresMinutes),
        '',
        `— ${brand.name}`
    ].join('\n');

    return { subject: content.subject, text, html, attachments };
};

export { passwordResetEmail };
