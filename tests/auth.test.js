/**
 * Contraseñas (cambio y recuperación por correo), gestión de cuentas de Administrador y límites
 * del cuerpo de la petición. MongoDB en memoria; el correo se intercepta (no sale de la máquina).
 * Ejecutar con: npm test
 */
import { after, before, beforeEach, describe, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

process.env.JWT_SECRET ??= 'test-secret';
process.env.FRONTEND_URL = 'http://localhost:5173';

const { default: app } = await import('../src/app.js');
const { dbCreateUser } = await import('../src/services/users.services.js');
const { ROLES } = await import('../src/config/roles.config.js');
const { default: userModel } = await import('../src/models/user.model.js');
const { mailer } = await import('../src/helpers/mail.helper.js');
const { recoveryLimiter } = await import('../src/middlewares/rate-limit.middleware.js');

const PASSWORD = 'Clave#2026';
const NEW_PASSWORD = 'Nueva#2027';

let mongo;
let server;
let baseUrl;
const tokens = {};
const ids = {};
const sent = [];

const request = async (method, path, { token, body, raw } = {}) => {
    const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers: { 'Content-Type': 'application/json', ...(token && { 'X-Token': token }) },
        body: raw ?? (body === undefined ? undefined : JSON.stringify(body))
    });
    const text = await response.text();

    return { status: response.status, body: text ? JSON.parse(text) : null };
};

const expectStatus = (response, status) => {
    assert.equal(response.status, status, JSON.stringify(response.body));

    return response.body;
};

const login = (email, password = PASSWORD) => request('POST', '/api/auth/login', { body: { email, password } });

const createUser = async (key, role, extra = {}) => {
    const user = await dbCreateUser({ name: `${key} prueba`, email: `${key}@cff.test`, password: PASSWORD, role, ...extra });
    ids[key] = String(user._id);
    tokens[key] = expectStatus(await login(`${key}@cff.test`), 200).token;
};

// Token en claro del enlace del correo (<frontend>/restablecer/<token>)
const tokenOf = (message) => /\/restablecer\/([a-f\d]{64})/.exec(message?.text ?? '')?.[1];

before(async () => {
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri());
    await Promise.all(mongoose.modelNames().map((name) => mongoose.model(name).init()));

    server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;

    await createUser('owner', ROLES.OWNER);
    await createUser('admin', ROLES.ADMIN);
    await createUser('admin2', ROLES.ADMIN);
    await createUser('employee', ROLES.EMPLOYEE, { phone: '3001112233' });
    await createUser('client', ROLES.CLIENT);
    await createUser('reset', ROLES.CLIENT);
    await createUser('change', ROLES.EMPLOYEE);

    // El correo no sale: se guarda para leer el enlace
    mock.method(mailer, 'send', async (message) => {
        sent.push(message);

        return { accepted: [ message.to ] };
    });
});

after(async () => {
    mock.restoreAll();
    server?.close();
    await mongoose.disconnect();
    await mongo?.stop();
});

beforeEach(() => recoveryLimiter.reset());

describe('Cuerpo de la petición', () => {
    test('una foto de producto (data: URL de cientos de KB) ya no se rechaza', async () => {
        const image = `data:image/jpeg;base64,${'A'.repeat(500 * 1024)}`;

        // Llega al controlador (credenciales inválidas), no se corta por tamaño
        expectStatus(await request('POST', '/api/auth/login', { body: { email: 'nadie@cff.test', password: image } }), 401);
    });

    test('un cuerpo mayor que el límite → 413 con mensaje claro (antes era 500)', async () => {
        const body = expectStatus(await request('POST', '/api/auth/login', { body: { email: 'x@cff.test', password: 'A'.repeat(3 * 1024 * 1024) } }), 413);

        assert.match(body.msg, /demasiado grande/);
    });
});

describe('Recuperación de contraseña', () => {
    test('forgot-password responde lo mismo exista o no la cuenta, y solo escribe a la que existe', async () => {
        sent.length = 0;

        const existing = expectStatus(await request('POST', '/api/auth/forgot-password', { body: { email: ' RESET@cff.test ' } }), 200);
        const missing = expectStatus(await request('POST', '/api/auth/forgot-password', { body: { email: 'nadie@cff.test' } }), 200);

        assert.equal(existing.msg, missing.msg);
        assert.equal(sent.length, 1);
        assert.equal(sent[0].to, 'reset@cff.test');
        assert.match(sent[0].subject, /Restablece tu contraseña/);
        assert.match(sent[0].html, /http:\/\/localhost:5173\/restablecer\/[a-f\d]{64}/);

        // En la BD solo queda el hash del token, con su vencimiento
        const stored = await userModel.findById(ids.reset).select('+resetPasswordToken +resetPasswordExpires');
        const token = tokenOf(sent[0]);

        assert.equal(stored.resetPasswordToken, createHash('sha256').update(token).digest('hex'));
        assert.ok(stored.resetPasswordExpires > new Date());

        // Y nunca sale en las respuestas de la API
        const self = expectStatus(await request('GET', `/api/users/${ids.reset}`, { token: tokens.reset }), 200).data;
        assert.equal(self.resetPasswordToken, undefined);
    });

    test('forgot-password valida el correo y no admite operadores de Mongo', async () => {
        expectStatus(await request('POST', '/api/auth/forgot-password', { body: {} }), 400);
        expectStatus(await request('POST', '/api/auth/forgot-password', { body: { email: { $ne: null } } }), 400);
        expectStatus(await request('POST', '/api/auth/forgot-password', { body: { email: 'sin-arroba' } }), 400);
    });

    test('reset-password: la nueva contraseña entra, la anterior y las sesiones abiertas dejan de valer, y el enlace es de un solo uso', async () => {
        sent.length = 0;
        expectStatus(await request('POST', '/api/auth/forgot-password', { body: { email: 'reset@cff.test' } }), 200);
        const token = tokenOf(sent[0]);
        const reset = (body) => request('POST', `/api/auth/reset-password/${token}`, { body });

        // Errores de forma: el enlace sigue sirviendo después de ellos
        expectStatus(await reset({ password: NEW_PASSWORD }), 400);
        expectStatus(await reset({ password: NEW_PASSWORD, confirmPassword: 'Otra#2027' }), 400);
        expectStatus(await reset({ password: 'debil', confirmPassword: 'debil' }), 400);

        // La sesión abierta antes del cambio todavía vale
        expectStatus(await request('GET', '/api/auth/renew-token', { token: tokens.reset }), 200);

        assert.match(expectStatus(await reset({ password: NEW_PASSWORD, confirmPassword: NEW_PASSWORD }), 200).msg, /Contraseña actualizada/);

        expectStatus(await login('reset@cff.test', PASSWORD), 401);
        expectStatus(await login('reset@cff.test', NEW_PASSWORD), 200);
        expectStatus(await request('GET', '/api/auth/renew-token', { token: tokens.reset }), 401);

        // Un solo uso
        expectStatus(await reset({ password: 'Otra#2028', confirmPassword: 'Otra#2028' }), 400);
    });

    test('reset-password rechaza enlaces inválidos o vencidos', async () => {
        expectStatus(await request('POST', '/api/auth/reset-password/123', { body: { password: NEW_PASSWORD, confirmPassword: NEW_PASSWORD } }), 400);
        expectStatus(await request('POST', `/api/auth/reset-password/${'a'.repeat(64)}`, { body: { password: NEW_PASSWORD, confirmPassword: NEW_PASSWORD } }), 400);

        sent.length = 0;
        expectStatus(await request('POST', '/api/auth/forgot-password', { body: { email: 'client@cff.test' } }), 200);
        await userModel.updateOne({ _id: ids.client }, { $set: { resetPasswordExpires: new Date(Date.now() - 1000) } });

        expectStatus(await request('POST', `/api/auth/reset-password/${tokenOf(sent[0])}`, { body: { password: NEW_PASSWORD, confirmPassword: NEW_PASSWORD } }), 400);
        expectStatus(await login('client@cff.test'), 200);
    });

    test('si el correo no se pudo enviar, el enlace queda anulado y la respuesta no cambia', async () => {
        mailer.send.mock.mockImplementationOnce(async () => {
            throw new Error('SMTP caído');
        });

        const consoleError = mock.method(console, 'error', () => {});
        expectStatus(await request('POST', '/api/auth/forgot-password', { body: { email: 'owner@cff.test' } }), 200);
        consoleError.mock.restore();

        const stored = await userModel.findById(ids.owner).select('+resetPasswordToken');
        assert.equal(stored.resetPasswordToken, undefined);
    });

    test('5 intentos cada 15 minutos por correo: el sexto → 429', async () => {
        for (let attempt = 1; attempt <= 5; attempt += 1) {
            expectStatus(await request('POST', '/api/auth/forgot-password', { body: { email: 'insistente@cff.test' } }), 200);
        }

        expectStatus(await request('POST', '/api/auth/forgot-password', { body: { email: 'insistente@cff.test' } }), 429);
        // Otro correo no se ve afectado
        expectStatus(await request('POST', '/api/auth/forgot-password', { body: { email: 'otro@cff.test' } }), 200);
    });
});

describe('Cambio de contraseña (con sesión)', () => {
    const change = (body, token = tokens.change) => request('PATCH', '/api/auth/change-password', { token, body });

    test('exige sesión y los tres campos', async () => {
        expectStatus(await change({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD, confirmPassword: NEW_PASSWORD }, null), 401);
        expectStatus(await change({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD }), 400);
        expectStatus(await change({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD, confirmPassword: 'Otra#2027' }), 400);
        expectStatus(await change({ currentPassword: { $ne: null }, newPassword: NEW_PASSWORD, confirmPassword: NEW_PASSWORD }), 400);
    });

    test('contraseña actual incorrecta → 400 (no 401: la sesión sigue abierta)', async () => {
        const body = expectStatus(await change({ currentPassword: 'Mala#2026', newPassword: NEW_PASSWORD, confirmPassword: NEW_PASSWORD }), 400);

        assert.match(body.msg, /actual no es correcta/);
        expectStatus(await request('GET', '/api/auth/renew-token', { token: tokens.change }), 200);
    });

    test('la nueva debe cumplir la política y ser distinta de la actual', async () => {
        expectStatus(await change({ currentPassword: PASSWORD, newPassword: 'debil', confirmPassword: 'debil' }), 400);
        expectStatus(await change({ currentPassword: PASSWORD, newPassword: PASSWORD, confirmPassword: PASSWORD }), 400);
    });

    test('cambio correcto: token nuevo que sigue valiendo, el anterior y la contraseña vieja ya no', async () => {
        const body = expectStatus(await change({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD, confirmPassword: NEW_PASSWORD }), 200);

        assert.ok(body.token);
        assert.equal(body.data.password, undefined);
        assert.equal(body.data.email, 'change@cff.test');

        expectStatus(await request('GET', '/api/auth/renew-token', { token: body.token }), 200);
        expectStatus(await request('GET', '/api/auth/renew-token', { token: tokens.change }), 401);
        expectStatus(await login('change@cff.test', PASSWORD), 401);
        expectStatus(await login('change@cff.test', NEW_PASSWORD), 200);
    });
});

describe('Cuentas: Owner y Administrador', () => {
    test('un Administrador no modifica ni desactiva a otro Administrador; el Owner sí', async () => {
        expectStatus(await request('PATCH', `/api/users/${ids.admin2}`, { token: tokens.admin, body: { status: false } }), 403);
        expectStatus(await request('PATCH', `/api/users/${ids.admin2}`, { token: tokens.admin, body: { email: 'mio@cff.test' } }), 403);
        expectStatus(await request('DELETE', `/api/users/${ids.admin2}`, { token: tokens.admin }), 403);

        const updated = expectStatus(await request('PATCH', `/api/users/${ids.admin2}`, { token: tokens.owner, body: { status: false } }), 200).data;
        assert.equal(updated.status, false);
        expectStatus(await request('PATCH', `/api/users/${ids.admin2}`, { token: tokens.owner, body: { status: true } }), 200);
    });

    test('un Administrador edita sus datos, pero no su rol ni su estado', async () => {
        const self = expectStatus(await request('PATCH', `/api/users/${ids.admin}`, {
            token: tokens.admin, body: { name: 'Admin Editado', role: ROLES.EMPLOYEE, status: false }
        }), 200).data;

        assert.equal(self.name, 'Admin Editado');
        assert.equal(self.role, ROLES.ADMIN);
        assert.equal(self.status, true);
    });

    test('crear o ascender cuentas de Administrador es del Owner', async () => {
        const body = { name: 'Nuevo admin', email: 'nuevoadmin@cff.test', password: PASSWORD, role: ROLES.ADMIN };

        expectStatus(await request('POST', '/api/users', { token: tokens.admin, body }), 403);
        expectStatus(await request('PATCH', `/api/users/${ids.employee}`, { token: tokens.admin, body: { role: ROLES.ADMIN } }), 403);

        const created = expectStatus(await request('POST', '/api/users', { token: tokens.owner, body }), 201).data;
        assert.equal(created.role, ROLES.ADMIN);
    });

    test('el Administrador sigue gestionando Empleados', async () => {
        expectStatus(await request('POST', '/api/users', {
            token: tokens.admin, body: { name: 'Nuevo empleado', email: 'nuevoempleado@cff.test', password: PASSWORD, role: ROLES.EMPLOYEE }
        }), 201);
        expectStatus(await request('PATCH', `/api/users/${ids.employee}`, { token: tokens.admin, body: { status: false } }), 200);
        expectStatus(await request('PATCH', `/api/users/${ids.employee}`, { token: tokens.admin, body: { status: true } }), 200);
    });

    test('los campos del servidor no se escriben desde el body (token de recuperación, baja)', async () => {
        const forged = 'b'.repeat(64);

        expectStatus(await request('PATCH', `/api/users/${ids.employee}`, {
            token: tokens.admin,
            body: {
                resetPasswordToken: createHash('sha256').update(forged).digest('hex'),
                resetPasswordExpires: new Date(Date.now() + 3600_000),
                deletedAt: new Date()
            }
        }), 200);

        expectStatus(await request('POST', `/api/auth/reset-password/${forged}`, { body: { password: NEW_PASSWORD, confirmPassword: NEW_PASSWORD } }), 400);
        assert.equal((await userModel.findById(ids.employee)).deletedAt, null);
    });

    test('quitar el teléfono de una cuenta (null o vacío) no choca con el índice único', async () => {
        await dbCreateUser({ name: 'Con teléfono', email: 'tel2@cff.test', password: PASSWORD, role: ROLES.EMPLOYEE, phone: '3004445566' });
        const other = await userModel.findOne({ email: 'tel2@cff.test' });

        const first = expectStatus(await request('PATCH', `/api/users/${ids.employee}`, { token: tokens.admin, body: { phone: null } }), 200).data;
        assert.equal(first.phone, undefined);

        const second = expectStatus(await request('PATCH', `/api/users/${other._id}`, { token: tokens.admin, body: { phone: '' } }), 200).data;
        assert.equal(second.phone, undefined);
    });
});
