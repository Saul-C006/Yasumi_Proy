import { pool } from '../config/db.js';

export const getAccessLogs = async (req, res) => {
    try {
        const [rows] = await pool.query(
            `SELECT l.id_log as id, l.ip_address as ip, l.evento, l.browser, l.fecha_hora, 
                    p.nombre, p.paterno, p.materno
             FROM LOG_ACCESO l
             JOIN PERSONA p ON l.id_usuario = p.idPersona
             ORDER BY l.fecha_hora DESC
             LIMIT 150`
        );

        const logs = rows.map(l => {
            const usuarioCompleto = `${l.nombre} ${l.paterno || ''}`.trim();
            return {
                id: l.id,
                usuario: usuarioCompleto,
                ip: l.ip || '127.0.0.1',
                evento: l.evento, // 'INGRESO' o 'SALIDA'
                browser: l.browser || 'Desconocido',
                fechaHora: new Date(l.fecha_hora).toLocaleString('es-BO')
            };
        });

        res.json(logs);
    } catch (error) {
        console.error('Error al obtener logs de acceso:', error);
        res.status(500).json({ error: 'Error al obtener logs de acceso del servidor' });
    }
};
