import { pool } from '../config/db.js';
import fs from 'fs';
import path from 'path';

// Obtener ruta absoluta de la carpeta pública del frontend
const getFrontendPublicDir = () => {
    return process.env.FRONTEND_PUBLIC_DIR || path.resolve(process.cwd(), '../yasumi-vite/public');
};

// Normalizar y limpiar el nombre de la categoría para el folder
const cleanCategoryName = (nombre) => {
    if (!nombre) return 'otros';
    return nombre
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "") // eliminar acentos
        .replace(/[^a-z0-9_-]/g, "_")    // caracteres no permitidos
        .replace(/_+/g, "_")             // colapsar guiones repetidos
        .trim();
};

// Guardar imagen enviada como Base64 en la carpeta pública de la categoría correspondiente
const guardarImagenBase64 = async (base64Str, originalName, id_categoria) => {
    try {
        // 1. Obtener nombre de la categoría
        const [rows] = await pool.query('SELECT nombre FROM CATEGORIA WHERE id_categoria = ?', [id_categoria]);
        const catNombre = rows.length > 0 ? rows[0].nombre : 'otros';
        const catFolder = cleanCategoryName(catNombre);

        // 2. Extraer datos del string Base64
        const matches = base64Str.match(/^data:([A-Za-z-+\/]+);base64,(.+)$/);
        if (!matches || matches.length !== 3) {
            throw new Error('Formato base64 inválido');
        }

        const fileBuffer = Buffer.from(matches[2], 'base64');
        const ext = path.extname(originalName) || '.jpg';
        const cleanName = path.basename(originalName, ext).replace(/[^a-zA-Z0-9_-]/g, '_').toLowerCase();
        const filename = `${Date.now()}_${cleanName}${ext}`;

        // 3. Ruta de destino en el frontend
        const publicDir = getFrontendPublicDir();
        const targetDir = path.join(publicDir, 'productos', catFolder);

        // 4. Asegurar que exista el directorio
        if (!fs.existsSync(targetDir)) {
            fs.mkdirSync(targetDir, { recursive: true });
        }

        // 5. Guardar archivo
        const targetPath = path.join(targetDir, filename);
        fs.writeFileSync(targetPath, fileBuffer);

        // Retornar ruta relativa que utilizará el navegador
        return `/productos/${catFolder}/${filename}`;
    } catch (error) {
        console.error('Error al guardar la imagen base64:', error);
        throw error;
    }
};

// Obtener todos los productos (con categoría vinculada)
export const getProductos = async (req, res) => {
    try {
        const [rows] = await pool.query(
            `SELECT p.id_producto as id, p.nombre, p.descripcion, p.tipo, p.imagen_url, p.activo, p.precio, 
                    p.stock_disponible as stock, p.stock_minimo, p.id_categoria, c.nombre as categoria
             FROM PRODUCTO p
             JOIN CATEGORIA c ON p.id_categoria = c.id_categoria
             ORDER BY p.id_producto DESC`
        );

        // Mapear los productos para el frontend
        const productos = rows.map(p => {
            const esUrl = p.imagen_url && (p.imagen_url.startsWith('http') || p.imagen_url.startsWith('/'));
            return {
                id: p.id,
                nombre: p.nombre,
                categoria: p.categoria,
                id_categoria: p.id_categoria,
                precio: Number(p.precio),
                stock: p.stock,
                stock_minimo: p.stock_minimo,
                descripcion: p.descripcion,
                tipo: p.tipo,
                imagen_url: p.imagen_url,
                emoji: esUrl ? '🌸' : (p.imagen_url || '🌸'),
                activo: Boolean(p.activo)
            };
        });

        res.json(productos);
    } catch (error) {
        console.error('Error al obtener productos:', error);
        res.status(500).json({ error: 'Error al obtener productos del servidor' });
    }
};

// Crear nuevo producto
export const crearProducto = async (req, res) => {
    const { nombre, descripcion, id_categoria, tipo, imagen_url, emoji, precio, stock, stock_minimo, imagen_base64, imagen_nombre } = req.body;

    try {
        let finalImageUrl = imagen_url || emoji || '🌸';

        // Si se envió imagen base64 por drag-and-drop
        if (imagen_base64 && imagen_nombre) {
            finalImageUrl = await guardarImagenBase64(imagen_base64, imagen_nombre, id_categoria);
        }

        const [result] = await pool.query(
            `INSERT INTO PRODUCTO (nombre, descripcion, id_categoria, tipo, imagen_url, precio, stock_disponible, stock_minimo, activo) 
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`,
            [nombre, descripcion || null, id_categoria, tipo || 'Estándar', finalImageUrl, precio, stock || 0, stock_minimo || 1]
        );

        res.json({
            ok: true,
            message: 'Producto creado exitosamente',
            id: result.insertId
        });
    } catch (error) {
        console.error('Error al crear producto:', error);
        res.status(500).json({ error: 'Error al crear producto en el servidor' });
    }
};

// Editar producto
export const editarProducto = async (req, res) => {
    const { id } = req.params;
    const { nombre, descripcion, id_categoria, tipo, imagen_url, emoji, precio, stock, stock_minimo, imagen_base64, imagen_nombre } = req.body;

    try {
        let finalImageUrl = imagen_url || emoji || '🌸';

        // Si se envió nueva imagen base64 por drag-and-drop
        if (imagen_base64 && imagen_nombre) {
            finalImageUrl = await guardarImagenBase64(imagen_base64, imagen_nombre, id_categoria);
        }

        await pool.query(
            `UPDATE PRODUCTO 
             SET nombre = ?, descripcion = ?, id_categoria = ?, tipo = ?, imagen_url = ?, precio = ?, stock_disponible = ?, stock_minimo = ?
             WHERE id_producto = ?`,
            [nombre, descripcion || null, id_categoria, tipo || 'Estándar', finalImageUrl, precio, stock, stock_minimo, id]
        );

        res.json({
            ok: true,
            message: 'Producto actualizado exitosamente'
        });
    } catch (error) {
        console.error('Error al editar producto:', error);
        res.status(500).json({ error: 'Error al editar producto en el servidor' });
    }
};

// Eliminación lógica (soft delete)
export const eliminarProducto = async (req, res) => {
    const { id } = req.params;

    try {
        await pool.query('UPDATE PRODUCTO SET activo = 0 WHERE id_producto = ?', [id]);
        res.json({
            ok: true,
            message: 'Producto desactivado (eliminado lógicamente) con éxito'
        });
    } catch (error) {
        console.error('Error al desactivar producto:', error);
        res.status(500).json({ error: 'Error al desactivar producto en el servidor' });
    }
};

// Reactivar producto
export const reactivarProducto = async (req, res) => {
    const { id } = req.params;

    try {
        await pool.query('UPDATE PRODUCTO SET activo = 1 WHERE id_producto = ?', [id]);
        res.json({
            ok: true,
            message: 'Producto reactivado con éxito'
        });
    } catch (error) {
        console.error('Error al reactivar producto:', error);
        res.status(500).json({ error: 'Error al reactivar producto en el servidor' });
    }
};
