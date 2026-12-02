/**
 * Límite de peticiones por ventana de tiempo, en memoria (sirve para UNA instancia del servidor).
 * Pasado el límite responde 429 con la cabecera Retry-After. El middleware devuelto expone
 * `reset()` para vaciar los contadores (lo usan las pruebas).
 *
 * @param {{ windowMs: number, max: number, message: string, keyOf?: (req) => string }} options
 */
const createRateLimiter = ({ windowMs, max, message, keyOf = (req) => req.ip }) => {
    const hits = new Map();  // clave → { count, resetAt }

    const limiter = (req, res, next) => {
        const now = Date.now();
        const key = keyOf(req);

        // Limpieza perezosa: los contadores vencidos no se acumulan sin fin
        if (hits.size > 1000) {
            for (const [ storedKey, entry ] of hits) if (entry.resetAt <= now) hits.delete(storedKey);
        }

        let entry = hits.get(key);

        if (!entry || entry.resetAt <= now) {
            entry = { count: 0, resetAt: now + windowMs };
            hits.set(key, entry);
        }

        entry.count += 1;

        if (entry.count > max) {
            res.set('Retry-After', String(Math.ceil((entry.resetAt - now) / 1000)));

            return res.status(429).json({ msg: message });
        }

        next();
    };

    limiter.reset = () => hits.clear();

    return limiter;
};

/**
 * Recuperación de contraseña: 5 intentos cada 15 minutos por IP y por correo (o por enlace).
 * Contando por correo, nadie llena de mensajes la bandeja de otra persona; contando por IP, un
 * mismo equipo no prueba enlaces sin fin.
 */
const recoveryLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 5,
    message: 'Demasiados intentos de recuperación. Espera unos minutos y vuelve a intentarlo',
    keyOf: (req) => `${req.ip}|${String(req.body?.email ?? req.params?.token ?? '').trim().toLowerCase()}`
});

export { createRateLimiter, recoveryLimiter };
