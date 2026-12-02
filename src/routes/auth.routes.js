import { Router } from 'express';

import { authMiddleware } from '../middlewares/authenticate.middleware.js';
import { recoveryLimiter } from '../middlewares/rate-limit.middleware.js';
import withoutRoleMiddleware from '../middlewares/without-role.middleware.js';
import { changePassword, forgotPassword, loginUser, resetPassword, verifyAuthenticate } from '../controllers/auth.controllers.js';
import { createUser } from '../controllers/users.controllers.js';

const router = Router();

// 1. Registro publico: el visitante ('Usuario') pasa a ser 'Cliente', rol que habilita el modulo de PQRS.
// withoutRoleMiddleware fuerza ese rol e ignora cualquier otro que venga en el body.
router.post('/register', withoutRoleMiddleware, createUser);

// 2. Login de Usuarios
router.post('/login', loginUser);

// 3. Renovacion de Credenciales (token)
router.get('/renew-token', authMiddleware, verifyAuthenticate);

// 4. Cambiar Contraseña (con sesión): exige la contraseña actual y entrega un token nuevo.
router.patch('/change-password', authMiddleware, changePassword);

// 5. Recuperar Cuenta (sin sesión): se pide el enlace por correo y con él se fija la nueva
// contraseña. recoveryLimiter: 5 intentos cada 15 minutos por IP y correo (o enlace).
router.post('/forgot-password', recoveryLimiter, forgotPassword);
router.post('/reset-password/:token', recoveryLimiter, resetPassword);

// 6. habilitar una cuenta registrada públicamente.

export default router;
