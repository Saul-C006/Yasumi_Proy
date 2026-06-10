import { pool } from '../config/db.js';

export const getUsuarios = async (req, res) => {
    try {
        const [rows] = await pool.query(
            `SELECT p.idPersona as id, p.nombre, p.paterno, p.materno, p.email, 
                    u.id_sucursal, u.rol, u.activo, u.fecha_creacion, u.ultimo_acceso
             FROM PERSONA p
             JOIN USUARIO u ON p.idPersona = u.id_usuario
             ORDER BY p.idPersona DESC`
        );

        const usuarios = rows.map(u => {
            const nombreCompleto = `${u.nombre} ${u.paterno || ''} ${u.materno || ''}`.trim();
            let rolFrontend = 'vendedor';
            const dbRol = (u.rol || '').toLowerCase().trim();
            if (dbRol === 'administrador' || dbRol === 'admin') {
                rolFrontend = 'admin';
            } else if (dbRol === 'cliente') {
                rolFrontend = 'cliente';
            }
            return {
                id: u.id,
                nombre: nombreCompleto,
                primerNombre: u.nombre,
                paterno: u.paterno,
                materno: u.materno,
                email: u.email,
                rol: rolFrontend,
                id_sucursal: u.id_sucursal,
                activo: Boolean(u.activo),
                fechaCreacion: new Date(u.fecha_creacion).toLocaleDateString('es-BO'),
                ultimoAcceso: u.ultimo_acceso ? new Date(u.ultimo_acceso).toLocaleString('es-BO') : null
            };
        });

        res.json(usuarios);
    } catch (error) {
        console.error('Error al obtener usuarios:', error);
        res.status(500).json({ error: 'Error al obtener usuarios del servidor' });
    }
};

export const toggleActivo = async (req, res) => {
    const { id } = req.params;

    try {
        // Obtenemos el estado actual
        const [rows] = await pool.query('SELECT activo FROM USUARIO WHERE id_usuario = ?', [id]);
        if (rows.length === 0) {
            return res.status(404).json({ error: 'Usuario no encontrado' });
        }

        const nuevoEstado = rows[0].activo ? 0 : 1;
        await pool.query('UPDATE USUARIO SET activo = ? WHERE id_usuario = ?', [nuevoEstado, id]);

        res.json({
            ok: true,
            message: `Usuario ${nuevoEstado ? 'activado' : 'desactivado'} exitosamente`,
            activo: Boolean(nuevoEstado)
        });
    } catch (error) {
        console.error('Error al cambiar estado de usuario:', error);
        res.status(500).json({ error: 'Error al cambiar estado de usuario en el servidor' });
    }
};
