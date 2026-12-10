// src/models/venta.js
const mongoose = require('mongoose');
const { DataTypes } = require('sequelize');
const sqliteDB = require('../databases/sqliteLocal');
const { atlasConnection, localConnection } = require('../databases/mongoPrincipal');
const getDBConnection = require('../databases/dbSelector');

// ======================================
// SCHEMA MONGODB (VENTAS)
// ======================================
const itemSchema = new mongoose.Schema(
  {
    productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    nombre: { type: String, required: true },
    cantidad: { type: Number, required: true },
    unidad: { type: String, default: 'kg' },
    costoUnitario: { type: Number, default: 0 }, // 👈 NUEVO
    precioUnitario: { type: Number, required: true },
    subtotal: { type: Number, required: true },
    ganancia: { type: Number, default: 0 }       // 👈 NUEVO
  },
  { _id: false }
);

const ventaSchema = new mongoose.Schema(
  {
    tipoCliente: {
      type: String,
      enum: ['general', 'pre-mayoreo', 'mayoreo'],
      default: 'general'
    },
    clienteNombre: { type: String },
    clienteTelefono: { type: String },
    clienteDireccion: { type: String, default: "Venta en mostrador" },
    items: [itemSchema],
    total: { type: Number, required: true },
    gananciaTotal: { type: Number, default: 0 }, // 👈 NUEVO
    estado: {
      type: String,
      enum: ['pendiente', 'impresa', 'cancelada'],
      default: 'pendiente'
    },
    creadoPor: { type: String },
    creadoEn: { type: Date, default: Date.now }
  },
  { collection: 'ventas' }
);

// ======================================
// VENTAS EN ATLAS (ONLINE) Y LOCAL (OFFLINE)
// ======================================
const VentaAtlas = atlasConnection.models.Venta || atlasConnection.model('Venta', ventaSchema);
const VentaLocal = localConnection.models.Venta || localConnection.model('Venta', ventaSchema);

function getVentaModel() {
  const conn = getDBConnection();
  return conn.models.Venta || conn.model('Venta', ventaSchema);
}
const VentaMongo = VentaAtlas;

// ======================================
// SQLITE — TABLAS DE RESPALDO
// ======================================
const VentaSQLite = sqliteDB.define('ventas', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  tipoCliente: DataTypes.STRING,
  clienteNombre: DataTypes.STRING,
  clienteTelefono: DataTypes.STRING,
  clienteDireccion: DataTypes.STRING,
  total: DataTypes.FLOAT,
  gananciaTotal: DataTypes.FLOAT, // 👈 NUEVO
  estado: DataTypes.STRING,
  creadoPor: DataTypes.STRING,
  creadoEn: DataTypes.DATE
}, { timestamps: false });

const VentaDetalleSQLite = sqliteDB.define('venta_detalles', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  ventaId: DataTypes.INTEGER,
  productId: DataTypes.STRING,
  nombre: DataTypes.STRING,
  cantidad: DataTypes.FLOAT,
  unidad: DataTypes.STRING,
  costoUnitario: DataTypes.FLOAT, // 👈 NUEVO
  precioUnitario: DataTypes.FLOAT,
  subtotal: DataTypes.FLOAT,
  ganancia: DataTypes.FLOAT       // 👈 NUEVO
}, { timestamps: false });

VentaSQLite.hasMany(VentaDetalleSQLite, { foreignKey: 'ventaId' });
VentaDetalleSQLite.belongsTo(VentaSQLite, { foreignKey: 'ventaId' });

// ======================================
// FUNCIONES KPI PARA REPORTES
// ======================================
const db = sqliteDB; 

VentaSQLite.totalVentasDelDia = () => new Promise((resolve) => {
  db.query("SELECT SUM(total) AS total FROM ventas WHERE DATE(creadoEn)=DATE('now')", { type: sqliteDB.QueryTypes.SELECT })
    .then(rows => resolve(rows[0]?.total || 0)).catch(() => resolve(0));
});

VentaSQLite.totalProductosVendidosHoy = () => new Promise((resolve) => {
  db.query(`SELECT SUM(cantidad) AS total FROM venta_detalles WHERE ventaId IN (SELECT id FROM ventas WHERE DATE(creadoEn)=DATE('now'))`, { type: sqliteDB.QueryTypes.SELECT })
    .then(rows => resolve(rows[0]?.total || 0)).catch(() => resolve(0));
});

VentaSQLite.totalGananciasDia = () => new Promise((resolve) => {
  db.query(`SELECT SUM(ganancia) AS ganancia FROM venta_detalles WHERE ventaId IN (SELECT id FROM ventas WHERE DATE(creadoEn)=DATE('now'))`, { type: sqliteDB.QueryTypes.SELECT })
    .then(rows => resolve(rows[0]?.ganancia || 0)).catch(() => resolve(0));
});

VentaSQLite.totalVentasSemana = () => new Promise((resolve) => {
  db.query("SELECT SUM(total) AS total FROM ventas WHERE creadoEn >= DATE('now','-7 days')", { type: sqliteDB.QueryTypes.SELECT })
    .then(rows => resolve(rows[0]?.total || 0)).catch(() => resolve(0));
});

VentaSQLite.totalVentasMes = () => new Promise((resolve) => {
  db.query("SELECT SUM(total) AS total FROM ventas WHERE STRFTIME('%m', creadoEn)=STRFTIME('%m','now')", { type: sqliteDB.QueryTypes.SELECT })
    .then(rows => resolve(rows[0]?.total || 0)).catch(() => resolve(0));
});

module.exports = { VentaMongo, VentaSQLite, VentaDetalleSQLite, getVentaModel, VentaAtlas, VentaLocal };

// ===============================================
// FORZAR ACTUALIZACIÓN DE TABLAS EN SQLITE
// ===============================================
(async () => {
  try {
    await VentaSQLite.sync({ alter: true });
    await VentaDetalleSQLite.sync({ alter: true });
    console.log("🟢 Tablas de ventas SQLite listas y actualizadas.");
  } catch (err) {
    console.log("❌ Error actualizando tablas de ventas en SQLite:", err.message);
  }
})();