import { createHash, randomBytes } from 'node:crypto';

import { generatePassword, verifyPassword } from '../helpers/bcrypt.helper.js';
import { HttpError } from '../helpers/http-error.helper.js';
import { mailer } from '../helpers/mail.helper.js';
import userModel, { emailRegex } from '../models/user.model.js';
import { passwordResetEmail } from '../templates/password-reset.template.js';

import { assertPasswordPolicy } from './users.services.js';

/**
 * CONTRASEÑAS: recuperación por correo (olvidé mi contraseña) y cambio con sesión iniciada.
 *
 * Recuperación:
 *   1. dbRequestPasswordReset: genera un token aleatorio de 256 bits, guarda SOLO su hash con un
 *      vencimiento y envía por correo el enlace <frontend>/restablecer/<token>.
 *   2. dbResetPassword: con el token del enlace (vigente y de un solo uso) guarda la nueva
 *      contraseña hasheada.
 * En ambos casos `passwordChangedAt` cambia y authMiddleware rechaza los tokens de sesión
 * firmados antes: cambiar la contraseña cierra las demás sesiones.
 */

const RESET_TOKEN_TTL_MINUTES = 15;

const INVALID_LINK = 'El enlace para restablecer la contraseña no es válido o ya venció. Solicita uno nuevo';

// Solo se guarda el hash: quien lea la base de datos no puede usar el enlace
const hashToken = (token) => createHash('sha256').update(token).digest('hex');

// Dirección de la app que abre el enlace del correo (FRONTEND_URL o el primer origen de CORS)
const frontendUrl = () => {
    const url = process.env.FRONTEND_URL || process.env.CORS_ORIGIN?.split(',')[0] || 'http://localhost:5173';

    return url.trim().replace(/\/+$/, '');
};

// Al fijar una contraseña nueva, el enlace de recuperación pendiente deja de servir
const CLEAR_RESET_TOKEN = { resetPasswordToken: '', resetPasswordExpires: '' };

/**
 * Envía el enlace de recuperación si el correo pertenece a una cuenta activa. No dice si la cuenta
 * existe (quien llama responde siempre lo mismo). Si el correo no sale, el token se anula.
 */
const dbRequestPasswordReset = async (email) => {
    // Mismo formato que exige el modelo User: un correo mal escrito no puede tener cuenta
    if (!emailRegex.test(email)) {
        throw new HttpError(400, 'El correo no tiene un formato válido', { email: 'El correo no tiene un formato válido' });
    }

    const user = await userModel.findOne({ email, status: true }).select('_id name email');

    if (!user) return;

    const token = randomBytes(32).toString('hex');

    await userModel.updateOne(
        { _id: user._id },
        { $set: { resetPasswordToken: hashToken(token), resetPasswordExpires: new Date(Date.now() + RESET_TOKEN_TTL_MINUTES * 60_000) } }
    );

    try {
        await mailer.send({
            to: user.email,
            ...passwordResetEmail({
                name: user.name,
                resetLink: `${frontendUrl()}/restablecer/${token}`,
                expiresMinutes: RESET_TOKEN_TTL_MINUTES
            })
        });
    } catch (error) {
        // Un enlace que nadie recibió no debe quedar vigente
        console.error('No se pudo enviar el correo de recuperación:', error);

        await userModel.updateOne({ _id: user._id, resetPasswordToken: hashToken(token) }, { $unset: CLEAR_RESET_TOKEN });
    }
};

/**
 * Fija la nueva contraseña con el token del enlace. Buscar por el token y borrarlo es UNA
 * operación atómica: dos envíos del mismo enlace no lo usan dos veces.
 */
const dbResetPassword = async (token, password) => {
    assertPasswordPolicy(password);

    const user = await userModel.findOneAndUpdate(
        { resetPasswordToken: hashToken(token), resetPasswordExpires: { $gt: new Date() }, status: true },
        {
            $set: { password: await generatePassword(password), passwordChangedAt: new Date() },
            $unset: CLEAR_RESET_TOKEN
        }
    );

    if (!user) throw new HttpError(400, INVALID_LINK);
};

/**
 * Cambio con sesión iniciada: exige la contraseña actual. Una contraseña actual incorrecta es
 * 400 y no 401: el 401 cierra la sesión en el Frontend, y aquí la sesión es válida.
 * Devuelve el usuario sin contraseña para emitir un token nuevo.
 */
const dbChangePassword = async (userId, currentPassword, newPassword) => {
    assertPasswordPolicy(newPassword);

    const user = await userModel.findOne({ _id: userId, status: true }).select('password');

    if (!user || !(await verifyPassword(currentPassword, user.password))) {
        throw new HttpError(400, 'La contraseña actual no es correcta', { currentPassword: 'La contraseña actual no es correcta' });
    }

    if (await verifyPassword(newPassword, user.password)) {
        throw new HttpError(400, 'La nueva contraseña debe ser distinta de la actual', { newPassword: 'Debe ser distinta de la actual' });
    }

    return await userModel.findOneAndUpdate(
        { _id: userId },
        {
            $set: { password: await generatePassword(newPassword), passwordChangedAt: new Date() },
            $unset: CLEAR_RESET_TOKEN
        },
        { returnDocument: 'after' }
    ).select('-password');
};

export {
    RESET_TOKEN_TTL_MINUTES,
    dbRequestPasswordReset,
    dbResetPassword,
    dbChangePassword
};
