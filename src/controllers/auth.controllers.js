import asyncHandler from '../helpers/async-handler.helper.js';
import { verifyPassword } from '../helpers/bcrypt.helper.js';
import { HttpError } from '../helpers/http-error.helper.js';
import { generateToken } from '../helpers/jwt.helper.js';
import { dbChangePassword, dbRequestPasswordReset, dbResetPassword } from '../services/auth.services.js';
import { dbGetUserByEmail } from '../services/users.services.js';

// Login y renovación emiten exactamente el mismo payload; el middleware lo resuelve por `_id`.
const buildTokenPayload = (user) => ({
    _id: user._id,
    name: user.name,
    email: user.email,
    role: user.role,
    status: user.status
});

// Documento de Mongoose → objeto plano sin la contraseña
const toPublicUser = (user) => {
    const { password, ...publicUser } = user.toObject();

    return publicUser;
};

const signOrFail = (user, message) => {
    const token = generateToken(buildTokenPayload(user));

    // generateToken devuelve null si la firma falla (p. ej. JWT_SECRET sin definir)
    if (!token) throw new HttpError(500, message);

    return token;
};

// Se exige texto no vacío: un objeto como { "$ne": null } sería un operador de consulta de Mongo
const isFilledString = (value) => typeof value === 'string' && value.trim() !== '';

const loginUser = asyncHandler(async (req, res) => {
    const { email, password } = req.body;

    // Se exige string: un objeto como { "$ne": null } se convertiría en un operador de consulta de Mongo
    if (typeof email !== 'string' || !email.trim()) {
        throw new HttpError(400, 'se olvido pasar el correo en el campo email');
    }

    if (typeof password !== 'string' || !password) {
        throw new HttpError(400, 'se olvido pasar la contraseña en el campo password');
    }

    const userFound = await dbGetUserByEmail(email);

    // Mismo 401 si el correo no existe o la contraseña falla: distinguirlos revela qué correos están registrados
    if (!userFound || !(await verifyPassword(password, userFound.password))) {
        throw new HttpError(401, 'Credenciales inválidas');
    }

    res.json({
        msg: 'Login de Usuario',
        token: signOrFail(userFound, 'No se pudo generar el token de acceso'),
        data: toPublicUser(userFound)
    });
}, 'No se pudo verificar la autenticidad de las credenciales');

// authMiddleware ya validó el token vigente y dejó el usuario en req.userFound: solo se emite uno nuevo.
const verifyAuthenticate = asyncHandler(async (req, res) => {
    res.json({
        msg: 'Autenticidad del token Verificado con exito',
        token: signOrFail(req.userFound, 'No se pudo renovar el token de acceso'),
        data: toPublicUser(req.userFound)
    });
}, 'No se pudo verificar la autenticidad de las credenciales');

/**
 * POST /api/auth/forgot-password  { email }
 * Responde SIEMPRE lo mismo, exista o no la cuenta: distinguirlo revelaría qué correos están
 * registrados. Si existe, le llega un enlace de un solo uso que vence en 15 minutos.
 */
const forgotPassword = asyncHandler(async (req, res) => {
    const { email } = req.body;

    if (!isFilledString(email)) {
        throw new HttpError(400, 'Escribe el correo de tu cuenta', { email: 'El correo es obligatorio' });
    }

    await dbRequestPasswordReset(email.trim().toLowerCase());

    res.json({
        msg: 'Si el correo está registrado, te enviamos un enlace para restablecer la contraseña. Revisa tu bandeja de entrada y la carpeta de spam',
        data: null
    });
}, 'No se pudo procesar la solicitud de recuperación');

/**
 * POST /api/auth/reset-password/:token  { password, confirmPassword }
 * El token es el del enlace del correo: 64 caracteres hexadecimales.
 */
const resetPassword = asyncHandler(async (req, res) => {
    const { password, confirmPassword } = req.body;

    if (!/^[a-f\d]{64}$/i.test(req.params.token)) {
        throw new HttpError(400, 'El enlace para restablecer la contraseña no es válido o ya venció. Solicita uno nuevo');
    }

    if (!isFilledString(password) || !isFilledString(confirmPassword)) {
        throw new HttpError(400, 'Debes enviar la contraseña nueva y su confirmación');
    }

    if (password !== confirmPassword) {
        throw new HttpError(400, 'Las contraseñas no coinciden', { confirmPassword: 'Las contraseñas no coinciden' });
    }

    await dbResetPassword(req.params.token, password);

    res.json({ msg: 'Contraseña actualizada. Ya puedes iniciar sesión con la nueva', data: null });
}, 'No se pudo restablecer la contraseña');

/**
 * PATCH /api/auth/change-password  { currentPassword, newPassword, confirmPassword }  (con sesión)
 * Responde como el login, con un token nuevo: las demás sesiones abiertas dejan de valer, pero
 * esta continúa.
 */
const changePassword = asyncHandler(async (req, res) => {
    const { currentPassword, newPassword, confirmPassword } = req.body;

    if (![ currentPassword, newPassword, confirmPassword ].every(isFilledString)) {
        throw new HttpError(400, 'Debes enviar la contraseña actual, la nueva y su confirmación');
    }

    if (newPassword !== confirmPassword) {
        throw new HttpError(400, 'Las contraseñas nuevas no coinciden', { confirmPassword: 'Las contraseñas no coinciden' });
    }

    const user = await dbChangePassword(req.userFound._id, currentPassword, newPassword);

    res.json({
        msg: 'Contraseña actualizada',
        token: signOrFail(user, 'No se pudo renovar el token de acceso'),
        data: toPublicUser(user)
    });
}, 'No se pudo cambiar la contraseña');

export {
    loginUser,
    verifyAuthenticate,
    forgotPassword,
    resetPassword,
    changePassword
};
