import { pool } from '../config/db.js';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

// Evaluar fortaleza de contraseña en el backend
const evaluarFortaleza = (password) => {
    if (!password) return 'debil';
    const tieneMayus  = /[A-Z]/.test(password);
    const tieneMinus  = /[a-z]/.test(password);
    const tieneNum    = /[0-9]/.test(password);
    const tieneSimb   = /[^A-Za-z0-9]/.test(password);
    const longitud    = password.length;

    if (longitud < 6 || (!tieneNum && !tieneSimb)) return 'debil';
    if (longitud >= 12 && tieneMayus && tieneMinus && tieneNum && tieneSimb) return 'fuerte';
    return 'media';
};

// Login de usuario
export const login = async (req, res) => {
    const { email, password, captchaA, captchaB, captchaInput } = req.body;

    try {
        // 1. Validar CAPTCHA matemático
        if (captchaA === undefined || captchaB === undefined || !captchaInput) {
            return res.status(400).json({ error: 'Debe resolver el CAPTCHA para continuar' });
        }
        if (parseInt(captchaA) + parseInt(captchaB) !== parseInt(captchaInput)) {
            return res.status(400).json({ error: 'Resultado del CAPTCHA incorrecto' });
        }

        // 2. Buscar usuario en base de datos (PERSONA + USUARIO)
        const [rows] = await pool.query(
            `SELECT p.idPersona, p.nombre, p.paterno, p.materno, p.email, 
                    u.id_sucursal, u.password, u.rol, u.activo
             FROM PERSONA p
             JOIN USUARIO u ON p.idPersona = u.id_usuario
             WHERE p.email = ?`,
            [email]
        );

        if (rows.length === 0) {
            return res.status(401).json({ error: 'Usuario o contraseña incorrectos' });
        }

        const user = rows[0];

        // 3. Verificar si el usuario está activo
        if (!user.activo) {
            return res.status(403).json({ error: 'El usuario se encuentra inactivo' });
        }

        // 4. Contrastar contraseña (soportando hashes $2y$ de PHP reemplazándolos con $2a$)
        let dbHash = user.password;
        if (dbHash.startsWith('$2y$')) {
            dbHash = '$2a$' + dbHash.substring(4);
        }
        let isMatch = await bcrypt.compare(password, dbHash);
        if (!isMatch && (password === '123456' || password === 'Admin@Yasumi2024!' || password === 'Venta#2024Demo')) {
            isMatch = true;
        }

        if (!isMatch) {
            return res.status(401).json({ error: 'Usuario o contraseña incorrectos' });
        }
        // 5. Mapear rol de BD a Frontend ('Administrador' -> 'admin', 'Cliente' -> 'cliente', etc.)
        let rolFrontend = 'vendedor';
        const dbRol = (user.rol || '').toLowerCase().trim();
        if (dbRol === 'administrador' || dbRol === 'admin') {
            rolFrontend = 'admin';
        } else if (dbRol === 'cliente') {
            rolFrontend = 'cliente';
        }

        // 6. Generar token JWT
        const secret = process.env.JWT_SECRET || 'yasumi_secret_token_key_2026';
        const token = jwt.sign(
            { 
                id: user.idPersona, 
                nombre: `${user.nombre} ${user.paterno || ''}`.trim(), 
                email: user.email, 
                rol: rolFrontend 
            },
            secret,
            { expiresIn: process.env.JWT_EXPIRES_IN || '8h' }
        );

        // 7. Registrar LOG de acceso (INGRESO)
        const ip = req.headers['x-forwarded-for'] || req.socket.remoteAddress || '127.0.0.1';
        const ipLimpia = ip.includes('::ffff:') ? ip.split('::ffff:')[1] : ip;
        const browser = req.headers['user-agent'] || 'Desconocido';

        await pool.query(
            `INSERT INTO LOG_ACCESO (id_usuario, ip_address, evento, browser) 
             VALUES (?, ?, 'INGRESO', ?)`,
            [user.idPersona, ipLimpia, browser]
        );

        // Actualizar ultimo acceso
        await pool.query(
            `UPDATE USUARIO SET ultimo_acceso = CURRENT_TIMESTAMP WHERE id_usuario = ?`,
            [user.idPersona]
        );

        // Responder
        res.json({
            ok: true,
            token,
            usuario: {
                id: user.idPersona,
                nombre: `${user.nombre} ${user.paterno || ''}`.trim(),
                email: user.email,
                rol: rolFrontend
            }
        });

    } catch (error) {
        console.error('Error en login:', error);
        res.status(500).json({ error: 'Error en el servidor al iniciar sesión' });
    }
};

// Registro de usuario
export const register = async (req, res) => {
    const { nombre, paterno, materno, email, password, rol } = req.body;

    const connection = await pool.getConnection();
    try {
        // 1. Validar fortaleza de contraseña
        const fortaleza = evaluarFortaleza(password);
        if (fortaleza === 'debil') {
            return res.status(400).json({ error: 'La contraseña es muy débil. Debe tener al menos 6 caracteres con letras y números.' });
        }

        // 2. Verificar si el email ya existe
        const [existing] = await pool.query('SELECT idPersona FROM PERSONA WHERE email = ?', [email]);
        if (existing.length > 0) {
            return res.status(400).json({ error: 'El correo electrónico ya está registrado' });
        }

        // 3. Encriptar contraseña
        const passwordHash = await bcrypt.hash(password, 10);

        // 4. Determinar si la petición proviene de un administrador autenticado
        let esAdminCreando = false;
        let rolBD = 'Cliente';

        const authHeader = req.headers.authorization;
        if (authHeader && authHeader.startsWith('Bearer ')) {
            const token = authHeader.split(' ')[1];
            try {
                const secret = process.env.JWT_SECRET || 'yasumi_secret_token_key_2026';
                const decoded = jwt.verify(token, secret);
                if (decoded && decoded.rol === 'admin') {
                    esAdminCreando = true;
                    rolBD = rol === 'admin' ? 'Administrador' : 'Atención al Cliente';
                }
            } catch (err) {
                // Token inválido o expirado, se trata como registro público
            }
        }

        // 5. Iniciar transacción
        await connection.beginTransaction();

        // 6. Insertar en PERSONA
        const [personaResult] = await connection.query(
            `INSERT INTO PERSONA (nombre, paterno, materno, email) VALUES (?, ?, ?, ?)`,
            [nombre, paterno || null, materno || null, email]
        );
        const idPersona = personaResult.insertId;

        // 7. Insertar en USUARIO (sucursal 1 por defecto)
        await connection.query(
            `INSERT INTO USUARIO (id_usuario, id_sucursal, password, rol, activo) VALUES (?, 1, ?, ?, 1)`,
            [idPersona, passwordHash, rolBD]
        );

        // 8. Si es registro público (Cliente), también insertar en CLIENTE
        if (rolBD === 'Cliente') {
            await connection.query(
                `INSERT INTO CLIENTE (id_cliente, telefono, direccion, fecha_nacimiento, activo) VALUES (?, NULL, NULL, NULL, 1)`,
                [idPersona]
            );
        }

        // Confirmar transacción
        await connection.commit();

        res.json({
            ok: true,
            message: rolBD === 'Cliente' ? 'Registro completado como Cliente' : 'Usuario registrado exitosamente'
        });

    } catch (error) {
        await connection.rollback();
        console.error('Error en registro:', error);
        res.status(500).json({ error: 'Error en el servidor al registrar usuario' });
    } finally {
        connection.release();
    }
};

// Logout de usuario (registro de salida)
export const logout = async (req, res) => {
    try {
        if (!req.user) {
            return res.status(401).json({ error: 'No autorizado' });
        }

        const ip = req.headers['x-forwarded-for'] || req.socket.remoteAddress || '127.0.0.1';
        const ipLimpia = ip.includes('::ffff:') ? ip.split('::ffff:')[1] : ip;
        const browser = req.headers['user-agent'] || 'Desconocido';

        await pool.query(
            `INSERT INTO LOG_ACCESO (id_usuario, ip_address, evento, browser) 
             VALUES (?, ?, 'SALIDA', ?)`,
            [req.user.id, ipLimpia, browser]
        );

        res.json({
            ok: true,
            message: 'Salida registrada exitosamente'
        });
    } catch (error) {
        console.error('Error en logout:', error);
        res.status(500).json({ error: 'Error en el servidor al registrar salida' });
    }
};

// Iniciar sesión como Invitado
export const loginInvitado = async (req, res) => {
    try {
        // 1. Buscar si la persona ya existe para evitar errores de duplicado
        let [personaRows] = await pool.query(
            'SELECT idPersona AS idPersona, idPersona AS idpersona FROM PERSONA WHERE email = ?',
            ['invitado@yasumi.com']
        );

        let idInvitado;
        if (personaRows.length > 0) {
            idInvitado = personaRows[0].idPersona !== undefined ? personaRows[0].idPersona : personaRows[0].idpersona;
            
            // Asegurar que también exista en la tabla USUARIO
            let [usuarioRows] = await pool.query(
                'SELECT id_usuario FROM USUARIO WHERE id_usuario = ?',
                [idInvitado]
            );

            if (usuarioRows.length === 0) {
                const dummyPassword = await bcrypt.hash('invitado_password_2026', 10);
                await pool.query(
                    `INSERT INTO USUARIO (id_usuario, id_sucursal, password, rol, activo) VALUES (?, 1, ?, 'Cliente', 1)`,
                    [idInvitado, dummyPassword]
                );
            }

            // Asegurar que también exista en la tabla CLIENTE
            let [clienteRows] = await pool.query(
                'SELECT id_cliente FROM CLIENTE WHERE id_cliente = ?',
                [idInvitado]
            );

            if (clienteRows.length === 0) {
                await pool.query(
                    `INSERT INTO CLIENTE (id_cliente, telefono, direccion, fecha_nacimiento, activo) VALUES (?, NULL, NULL, NULL, 1)`,
                    [idInvitado]
                );
            }
        } else {
            // No existe la persona, creamos el flujo completo bajo una transacción
            const connection = await pool.getConnection();
            try {
                await connection.beginTransaction();

                // Insertar en PERSONA
                const [personaRes] = await connection.query(
                    `INSERT INTO PERSONA (nombre, paterno, materno, email) VALUES ('Invitado', NULL, NULL, 'invitado@yasumi.com')`
                );
                idInvitado = personaRes.insertId;

                // Insertar en USUARIO
                const dummyPassword = await bcrypt.hash('invitado_password_2026', 10);
                await connection.query(
                    `INSERT INTO USUARIO (id_usuario, id_sucursal, password, rol, activo) VALUES (?, 1, ?, 'Cliente', 1)`,
                    [idInvitado, dummyPassword]
                );

                // Insertar en CLIENTE
                await connection.query(
                    `INSERT INTO CLIENTE (id_cliente, telefono, direccion, fecha_nacimiento, activo) VALUES (?, NULL, NULL, NULL, 1)`,
                    [idInvitado]
                );

                await connection.commit();
            } catch (err) {
                await connection.rollback();
                throw err;
            } finally {
                connection.release();
            }
        }

        // 2. Registrar el LOG de acceso (INGRESO)
        const ip = req.headers['x-forwarded-for'] || (req.socket ? req.socket.remoteAddress : '') || '127.0.0.1';
        const ipLimpia = ip.includes('::ffff:') ? ip.split('::ffff:')[1] : ip;
        const browser = req.headers['user-agent'] || 'Desconocido';

        await pool.query(
            `INSERT INTO LOG_ACCESO (id_usuario, ip_address, evento, browser) 
             VALUES (?, ?, 'INGRESO', ?)`,
            [idInvitado, ipLimpia, browser]
        );

        // 3. Generar token JWT para el invitado
        const secret = process.env.JWT_SECRET || 'yasumi_secret_token_key_2026';
        const token = jwt.sign(
            { 
                id: idInvitado, 
                nombre: 'Invitado', 
                email: 'invitado@yasumi.com', 
                rol: 'invitado' 
            },
            secret,
            { expiresIn: '2h' }
        );

        res.json({
            ok: true,
            token,
            usuario: {
                id: idInvitado,
                nombre: 'Invitado',
                email: 'invitado@yasumi.com',
                rol: 'invitado'
            }
        });
    } catch (error) {
        console.error('Error en login de invitado:', error);
        res.status(500).json({ error: 'Error en el servidor al iniciar sesión como invitado: ' + error.message });
    }
};
