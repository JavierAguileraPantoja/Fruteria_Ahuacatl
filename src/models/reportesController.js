// ======================================================================
// 📊 REPORTES CONTROLLER — AHUACATL
//      (MERMAS + CORTE POR USUARIO + TICKETS + CSV + PDF + EXCEL + FINANZAS PATRÓN)
// ======================================================================

const moment = require("moment");
const ExcelJS = require("exceljs");
const PDFDocument = require("pdfkit");
const { Op } = require("sequelize");

const { getEstadoInternet } = require("../databases/mongoPrincipal");
const {
  VentaMongo,
  VentaSQLite,
  VentaDetalleSQLite
} = require("./venta");
const { getProductModel } = require("./product");
const { getUserModel } = require("./users");
const solicitudesManager = require("../utils/solicitudesManager"); // 👈 GASTOS

// -----------------------------------------------------
// 🛠 Normalizar fecha YYYY-MM-DD
// -----------------------------------------------------
function fechaISO(date) {
  return moment(date).format("YYYY-MM-DD");
}

// -----------------------------------------------------
// 🛠 Rango según periodo
// -----------------------------------------------------
function obtenerRango(req, periodoForzado = null) {
  const periodo = periodoForzado || req.query.periodo || "hoy";
  const desde = req.query.desde;
  const hasta = req.query.hasta;

  let inicio;
  let fin;

  switch (periodo) {
    case "hoy":
      inicio = moment().startOf("day");
      fin = moment().endOf("day");
      break;
    case "semana":
      inicio = moment().startOf("isoweek");
      fin = moment().endOf("isoweek");
      break;
    case "mes":
      inicio = moment().startOf("month");
      fin = moment().endOf("month");
      break;
    case "anio":
      inicio = moment().startOf("year");
      fin = moment().endOf("year");
      break;
    case "rango":
      inicio = desde ? moment(desde).startOf("day") : moment().startOf("day");
      fin = hasta ? moment(hasta).endOf("day") : moment().endOf("day");
      break;
    default:
      inicio = moment().startOf("day");
      fin = moment().endOf("day");
      break;
  }

  return { inicio, fin, periodo };
}

// -----------------------------------------------------
// 🛠 Cargar ventas rango (Atlas → SQLite)
// -----------------------------------------------------
async function cargarVentasRango(inicioDate, finDate, soloUsuarioEmail = null) {
  const online = getEstadoInternet();
  let ventasRAW = [];

  if (online) {
    try {
      const filtro = {
        creadoEn: { $gte: inicioDate, $lte: finDate }
      };
      if (soloUsuarioEmail) {
        filtro.creadoPor = soloUsuarioEmail;
      }
      ventasRAW = await VentaMongo.find(filtro).sort({ creadoEn: -1 });
    } catch (e) {
      console.log("⚠ Atlas no respondió, usando SQLite:", e.message);
    }
  }

  if (!ventasRAW.length) {
    const where = {
      creadoEn: { [Op.between]: [inicioDate, finDate] }
    };
    if (soloUsuarioEmail) {
      where.creadoPor = soloUsuarioEmail;
    }

    const ventasSQL = await VentaSQLite.findAll({
      where,
      include: [VentaDetalleSQLite],
      order: [["creadoEn", "DESC"]]
    });

    ventasRAW = ventasSQL.map((v) => ({
      _id: v.id,
      creadoEn: v.creadoEn,
      tipoCliente: v.tipoCliente,
      clienteNombre: v.clienteNombre,
      clienteTelefono: v.clienteTelefono,
      creadoPor: v.creadoPor,
      total: v.total,
      items: v.venta_detalles.map((i) => ({
        nombre: i.nombre,
        cantidad: i.cantidad,
        unidad: i.unidad,
        costoUnitario: i.costoUnitario || 0,
        precioUnitario: i.precioUnitario,
        subtotal: i.subtotal
      }))
    }));
  }

  const ventasNormalizadas = ventasRAW.map((v) => ({
    _id: v._id,
    creadoEn: v.creadoEn,
    tipoCliente: v.tipoCliente || "general",
    clienteNombre: v.clienteNombre || "Mostrador",
    clienteTelefono: v.clienteTelefono || "",
    creadoPor: v.creadoPor || "",
    total: v.total || 0,
    items: (v.items || []).map((i) => ({
      nombre: i.nombre,
      cantidad: Number(i.cantidad || 0),
      unidad: i.unidad || "kg",
      costoUnitario: Number(i.costoUnitario || 0),
      precioUnitario: Number(i.precioUnitario || 0),
      subtotal: Number(i.subtotal || (i.cantidad || 0) * (i.precioUnitario || 0))
    }))
  }));

  return ventasNormalizadas;
}

// -----------------------------------------------------
// 🛠 Agrupar ventas por producto
// -----------------------------------------------------
function agruparPorProducto(ventasNormalizadas) {
  const mapa = {};
  ventasNormalizadas.forEach((v) => {
    (v.items || []).forEach((i) => {
      if (!mapa[i.nombre]) {
        mapa[i.nombre] = { producto: i.nombre, unidades: 0, totalVenta: 0 };
      }
      mapa[i.nombre].unidades += i.cantidad;
      mapa[i.nombre].totalVenta += i.subtotal;
    });
  });
  return Object.values(mapa).sort((a, b) => b.unidades - a.unidades);
}

// ======================================================================
// 🔹 FUNCIONES AVANZADAS
// ======================================================================

function productosMasMenosVendidos(ventasNormalizadas) {
  const mapa = {};
  ventasNormalizadas.forEach(v => {
    (v.items || []).forEach(i => {
      if (!mapa[i.nombre]) mapa[i.nombre] = 0;
      mapa[i.nombre] += i.cantidad;
    });
  });

  const arr = Object.entries(mapa).map(([producto, cantidad]) => ({ producto, cantidad }));
  const masVendidos = [...arr].sort((a, b) => b.cantidad - a.cantidad).slice(0, 10);
  const menosVendidos = [...arr].sort((a, b) => a.cantidad - b.cantidad).slice(0, 10);
  return { masVendidos, menosVendidos };
}

function utilidadPorProducto(ventasNormalizadas, productos) {
  const mapa = {};
  ventasNormalizadas.forEach(v => {
    (v.items || []).forEach(i => {
      const prodInfo = productos.find(p => p.nombre === i.nombre);
      const costoGuardado = Number(i.costoUnitario || 0);
      const compra = costoGuardado > 0 ? costoGuardado : (prodInfo ? (prodInfo.precio_compra || 0) : 0);

      if (!mapa[i.nombre]) {
        mapa[i.nombre] = { producto: i.nombre, vendidos: 0, venta: 0, compra: 0 };
      }
      mapa[i.nombre].vendidos += i.cantidad;
      mapa[i.nombre].venta += i.subtotal;
      mapa[i.nombre].compra += i.cantidad * compra;
    });
  });

  return Object.values(mapa).map(m => ({ ...m, ganancia: m.venta - m.compra }));
}

function utilidadPorCategoria(ventasNormalizadas, productos) {
  const mapa = {};
  ventasNormalizadas.forEach(v => {
    (v.items || []).forEach(i => {
      const prodInfo = productos.find(p => p.nombre === i.nombre);
      if (!prodInfo) return;

      const categoria = prodInfo.categoria || "Sin categoría";
      const costoGuardado = Number(i.costoUnitario || 0);
      const compra = costoGuardado > 0 ? costoGuardado : (prodInfo.precio_compra || 0);

      if (!mapa[categoria]) {
        mapa[categoria] = { categoria, vendidos: 0, venta: 0, compra: 0 };
      }
      mapa[categoria].vendidos += i.cantidad;
      mapa[categoria].venta += i.subtotal;
      mapa[categoria].compra += i.cantidad * compra;
    });
  });

  return Object.values(mapa).map(c => ({ ...c, ganancia: c.venta - c.compra }));
}

function calcularPerdidasPorMermas(productos) {
  const mermasDetalle = [];
  let totalPerdidas = 0;

  productos.forEach(p => {
    if (Array.isArray(p.mermas) && p.mermas.length > 0) {
      p.mermas.forEach(m => {
        const perdida = (p.precio_compra || 0) * (m.cantidad || 0);
        totalPerdidas += perdida;
        mermasDetalle.push({
          producto: p.nombre,
          cantidad: m.cantidad,
          motivo: m.motivo,
          fecha: m.fecha,
          usuario: m.registradoPor,
          perdida
        });
      });
    }
  });

  return { totalPerdidas, mermasDetalle };
}

async function ventasPorPeriodos() {
  const dia = await VentaSQLite.totalVentasDelDia();
  const semana = await VentaSQLite.totalVentasSemana();
  const mes = await VentaSQLite.totalVentasMes();
  return { dia, semana, mes };
}

async function compararPeriodos(inicio, fin) {
  const inicioDate = inicio.toDate();
  const finDate = fin.toDate();

  const ventasPeriodo = await VentaSQLite.findAll({
    where: { creadoEn: { [Op.between]: [inicioDate, finDate] } }
  });

  const dias = fin.diff(inicio, "days") + 1;
  const inicioPrev = inicio.clone().subtract(dias, "days");
  const finPrev = fin.clone().subtract(dias, "days");

  const ventasPeriodoPrev = await VentaSQLite.findAll({
    where: { creadoEn: { [Op.between]: [inicioPrev.toDate(), finPrev.toDate()] } }
  });

  const totalActual = ventasPeriodo.reduce((a, v) => a + (v.total || 0), 0);
  const totalPrev = ventasPeriodoPrev.reduce((a, v) => a + (v.total || 0), 0);

  return { totalActual, totalPrev, diferencia: totalActual - totalPrev };
}

function rotacionInventarios(productos, ventasNormalizadas) {
  const mapaVendidos = {};
  ventasNormalizadas.forEach(v => {
    (v.items || []).forEach(i => {
      mapaVendidos[i.nombre] = (mapaVendidos[i.nombre] || 0) + i.cantidad;
    });
  });

  return productos.map(p => {
    const vendidos = mapaVendidos[p.nombre] || 0;
    const totalStock = (p.stock_precio_viejo || 0) + (p.stock_precio_nuevo || 0) || p.stock || 0;
    return {
      producto: p.nombre,
      vendidos,
      stockActual: totalStock,
      rotacion: (vendidos + totalStock) === 0 ? 0 : vendidos / (vendidos + totalStock)
    };
  });
}

function stockCritico(productos) {
  return productos.filter(p => p.stock <= (p.minimo || 0));
}

function proyeccionCompras(ventasNormalizadas, productos) {
  const mapa = {};
  ventasNormalizadas.forEach(v => {
    (v.items || []).forEach(i => {
      if (!mapa[i.nombre]) mapa[i.nombre] = 0;
      mapa[i.nombre] += i.cantidad;
    });
  });

  const diasBase = 7;
  return productos.map(p => {
    const vendidos = mapa[p.nombre] || 0;
    const promedioDia = vendidos / diasBase;
    return {
      producto: p.nombre,
      vendidoUltSemana: vendidos,
      promedioDia,
      recomendadoComprar: Math.max(0, (p.minimo || 0) - (p.stock || 0)) + promedioDia * 3
    };
  });
}

// ======================================================================
// 🟩 DASHBOARD PRINCIPAL DE REPORTES (/reportes)
// ======================================================================
exports.verReportes = async (req, res) => {
  try {
    const { inicio, fin } = obtenerRango(req);
    const inicioDate = inicio.toDate();
    const finDate = fin.toDate();

    const Product = getProductModel();
    const productos = await Product.find().sort({nombre:1});

    const ventasNormalizadas = await cargarVentasRango(inicioDate, finDate, null);

    // Respaldo de costo actual por producto
    const costosProductos = {};
    productos.forEach((p) => {
      costosProductos[p.nombre] = Number(p.precio_compra || 0);
    });

    // Transformación plana para la tabla de Ventas acumuladas
    const ventas = ventasNormalizadas.flatMap((v) =>
      (v.items || []).map((i) => {
        const costoGuardado = Number(i.costoUnitario || 0);
        const costoFallback = costosProductos[i.nombre] || 0;

        return {
          id: v._id,
          producto: i.nombre,
          cantidad: i.cantidad,
          costoUnitario: costoGuardado > 0 ? costoGuardado : costoFallback,
          precio_venta: i.precioUnitario,
          fecha: fechaISO(v.creadoEn)
        };
      })
    );

    const totalVentasPeriodo = ventasNormalizadas.reduce((acc, v) => acc + (v.total || 0), 0);
    const totalProductosVendidos = ventas.reduce((acc, v) => acc + v.cantidad, 0);

    // Utilidades por producto
    const datos = [];
    productos.forEach((p) => {
      const ventasProd = ventas.filter((v) => v.producto === p.nombre);
      if (!ventasProd.length) return;

      const cantidadVendida = ventasProd.reduce((acc, v) => acc + v.cantidad, 0);
      const totalVenta = ventasProd.reduce((acc, v) => acc + v.cantidad * v.precio_venta, 0);
      const totalCompra = ventasProd.reduce((acc, v) => acc + v.cantidad * v.costoUnitario, 0);

      datos.push({
        producto: p.nombre,
        compra: totalCompra,
        venta: totalVenta,
        ganancia: totalVenta - totalCompra
      });
    });

    const totalGanancias = datos.reduce((acc, d) => acc + d.ganancia, 0);

    // Top 10
    const conteo = {};
    ventas.forEach((v) => {
      conteo[v.producto] = (conteo[v.producto] || 0) + v.cantidad;
    });
    const best = Object.entries(conteo)
      .map(([producto, total]) => ({ producto, total }))
      .sort((a, b) => b.total - a.total)
      .slice(0, 10);

    const kpi_alertas = productos.filter((p) => p.stock <= (p.minimo || 0)).length;

    // MERMAS
    let mermasMongo = [];
    try {
      productos.forEach((p) => {
        if (Array.isArray(p.mermas) && p.mermas.length > 0) {
          p.mermas.forEach((m) => {
            const f = new Date(m.fecha);
            if (f >= inicioDate && f <= finDate) {
              const perdida = Number(p.precio_compra || 0) * Number(m.cantidad || 0);
              mermasMongo.push({
                producto: p.nombre,
                cantidad: m.cantidad,
                motivo: m.motivo,
                fecha: fechaISO(m.fecha),
                usuario: m.registradoPor || "Desconocido",
                perdida
              });
            }
          });
        }
      });
      mermasMongo.sort((a, b) => new Date(b.fecha) - new Date(a.fecha));
    } catch (err) {
      console.log("❌ Error obteniendo mermas:", err.message);
    }

    const totalMermas = mermasMongo.reduce((acc, m) => acc + (m.cantidad || 0), 0);
    const totalMermasDinero = mermasMongo.reduce((acc, m) => acc + (m.perdida || 0), 0);

    // =====================================================
    // 💰 GASTOS OPERATIVOS (SOLICITUDES) Y FINANZAS PATRÓN
    // =====================================================
    let gastosDetalle = [];
    let totalGastos = 0;

    try {
      const todasSolicitudes = await solicitudesManager.obtenerSolicitudes();
      const estadosGasto = ["aprobada", "comprada", "comprobada"];

      gastosDetalle = todasSolicitudes
        .filter((s) => {
          if (!estadosGasto.includes(s.estado)) return false;
          const fechaRef = s.fechaAprobacion || s.fechaCompra || s.createdAt;
          const f = new Date(fechaRef);
          return f >= inicioDate && f <= finDate;
        })
        .map((s) => {
          const monto = Number(
            s.montoReal && s.montoReal > 0 ? s.montoReal : (s.montoEstimado || 0)
          );
          return {
            categoria: s.categoria || "General",
            concepto: s.concepto || "",
            solicitante: s.solicitanteNombre || "",
            aprobadoPor: s.aprobadoPorNombre || "",
            estado: s.estado,
            monto,
            fecha: fechaISO(s.fechaAprobacion || s.fechaCompra || s.createdAt)
          };
        });

      totalGastos = gastosDetalle.reduce((acc, g) => acc + g.monto, 0);
    } catch (err) {
      console.log("❌ Error obteniendo gastos de solicitudes:", err.message);
    }

    const totalVentaFinanzas = ventas.reduce(
      (acc, v) => acc + (Number(v.cantidad || 0) * Number(v.precio_venta || 0)),
      0
    );
    const totalCostoFinanzas = ventas.reduce(
      (acc, v) => acc + (Number(v.cantidad || 0) * Number(v.costoUnitario || 0)),
      0
    );
    const utilidadBruta = totalVentaFinanzas - totalCostoFinanzas;
    const gananciaNeta = utilidadBruta - totalMermasDinero - totalGastos;

    const finanzas = {
      totalVenta: totalVentaFinanzas,
      totalCosto: totalCostoFinanzas,
      totalMermas: totalMermasDinero,
      totalGastos,
      utilidadBruta,
      gananciaNeta
    };
    // =====================================================

    const { masVendidos, menosVendidos } = productosMasMenosVendidos(ventasNormalizadas);
    const utilidadesDetalladas = utilidadPorProducto(ventasNormalizadas, productos);
    const utilidadesPorCategoria = utilidadPorCategoria(ventasNormalizadas, productos);
    const { totalPerdidas, mermasDetalle } = calcularPerdidasPorMermas(productos);
    const periodos = await ventasPorPeriodos();
    const comparativa = await compararPeriodos(inicio, fin);
    const rotacion = rotacionInventarios(productos, ventasNormalizadas);
    const productosStockCritico = stockCritico(productos);
    const proyeccionesCompra = proyeccionCompras(ventasNormalizadas, productos);

    res.render("reportes", {
      title: "Reportes del Sistema",
      user: req.user,
      ventas,
      datos,
      productos,
      best,
      preciosSniim: req.preciosSniim || [],
      mermasMongo,
      totalMermas,
      finanzas,
      gastosDetalle,
      kpi_dia: totalVentasPeriodo,
      kpi_semana: 0,
      kpi_mes: 0,
      kpi_total_productos: totalProductosVendidos,
      kpi_ganancias: totalGanancias,
      kpi_alertas,
      masVendidos,
      menosVendidos,
      utilidadesDetalladas,
      utilidadesPorCategoria,
      totalPerdidasMermas: totalPerdidas,
      mermasDetalle,
      periodos,
      comparativa,
      rotacion,
      productosStockCritico,
      proyeccionesCompra
    });
  } catch (err) {
    console.log("❌ Error en reportes:", err);
    res.send("Error generando reportes.");
  }
};

// ======================================================================
// RESTO DE FUNCIONES (CORTES, TICKETS, CSV, PDF, EXCEL)
// ======================================================================
exports.seleccionarUsuarioCorte = async (req, res) => {
  try {
    const User = getUserModel();
    const vendedores = await User.find({
      role: { $in: ["vendedor", "administrador", "dueno"] },
      activo: { $ne: false }
    }).sort({ name: 1 });

    res.render("seleccionar_usuario_corte", { user: req.user, vendedores });
  } catch (err) {
    console.error(err);
    res.send("Error cargando vendedores.");
  }
};

exports.ticketReporteDiario = async (req, res) => {
  try {
    const { inicio, fin } = obtenerRango(req);
    const ventasNormalizadas = await cargarVentasRango(inicio.toDate(), fin.toDate(), null);
    const totalVentas = ventasNormalizadas.reduce((acc, v) => acc + (v.total || 0), 0);

    let totalArticulos = 0;
    ventasNormalizadas.forEach(v => (v.items || []).forEach(i => { totalArticulos += i.cantidad; }));

    const gananciaDia = totalVentas * 0.3;
    const agrupados = agruparPorProducto(ventasNormalizadas);
    const productosDestacados = agrupados.slice(0, 10).map(p => ({ nombre: p.producto, cantidad: p.unidades }));

    const vendedores = {};
    ventasNormalizadas.forEach(v => {
      const usuario = v.creadoPor || "Sin usuario";
      if (!vendedores[usuario]) vendedores[usuario] = { ventas: 0, tickets: 0 };
      vendedores[usuario].ventas += v.total || 0;
      vendedores[usuario].tickets++;
    });

    res.render("ticket_reporteDiary", {
      tipoReporte: "CORTE DIARIO",
      user: req.user,
      fechaCorte: new Date(),
      horaCorte: new Date(),
      totalVentas,
      totalArticulos,
      gananciaDia,
      ticketsEmitidos: ventasNormalizadas.length,
      clientesAtendidos: new Set(ventasNormalizadas.map(v => v.clienteNombre || "Mostrador")).size,
      dineroEsperado: totalVentas,
      productosDestacados,
      resumenUsuarios: Object.entries(vendedores)
        .map(([usuario, datos]) => ({ usuario, ...datos }))
        .sort((a, b) => b.ventas - a.ventas)
    });
  } catch (err) {
    console.error("❌ Error en ticketReporteDiario:", err);
    res.send("Error generando ticket de reporte diario.");
  }
};

exports.reporteDiarioUsuario = async (req, res) => {
  try {
    const { inicio, fin } = obtenerRango(req);
    const usuario = req.query.usuario || req.user.name;
    const ventasNormalizadas = await cargarVentasRango(inicio.toDate(), fin.toDate(), usuario);

    const totalVentas = ventasNormalizadas.reduce((acc, v) => acc + (v.total || 0), 0);
    let totalArticulos = 0;
    ventasNormalizadas.forEach(v => (v.items || []).forEach(i => { totalArticulos += i.cantidad; }));

    const agrupados = agruparPorProducto(ventasNormalizadas);
    const productosDestacados = agrupados.slice(0, 10).map(p => ({ nombre: p.producto, cantidad: p.unidades }));

    res.render("ticket_reporteDiary", {
      tipoReporte: "CORTE DE CAJA DEL VENDEDOR",
      user: { name: usuario },
      fechaCorte: new Date(),
      horaCorte: new Date(),
      totalVentas,
      totalArticulos,
      ticketsEmitidos: ventasNormalizadas.length,
      clientesAtendidos: new Set(ventasNormalizadas.map(v => v.clienteNombre || "Mostrador")).size,
      dineroEsperado: totalVentas,
      gananciaDia: totalVentas * 0.3,
      productosDestacados
    });
  } catch (err) {
    console.error("❌ Error en reporteDiarioUsuario:", err);
    res.send("Error generando reporte por usuario.");
  }
};

exports.csvReporteDiario = async (req, res) => {
  try {
    const { inicio, fin } = obtenerRango(req, "hoy");
    const emailUsuario = req.user ? req.user.email : null;
    const ventasNormalizadas = await cargarVentasRango(inicio.toDate(), fin.toDate(), emailUsuario);

    let filas = [];
    ventasNormalizadas.forEach(v => {
      (v.items || []).forEach(i => {
        filas.push({
          fecha: fechaISO(v.creadoEn),
          producto: i.nombre,
          cantidad: i.cantidad,
          unidad: i.unidad,
          precioUnitario: i.precioUnitario,
          subtotal: i.subtotal,
          tipoCliente: v.tipoCliente,
          cliente: v.clienteNombre,
          vendedor: v.creadoPor
        });
      });
    });

    let csv = "Fecha,Producto,Cantidad,Unidad,PrecioUnitario,Subtotal,TipoCliente,Cliente,Vendedor\n";
    filas.forEach(f => {
      csv += [
        f.fecha, f.producto, f.cantidad, f.unidad,
        f.precioUnitario.toFixed(2), f.subtotal.toFixed(2),
        f.tipoCliente, f.cliente, f.vendedor
      ].map(v => `"${String(v).replace(/"/g, '""')}"`).join(",") + "\n";
    });

    res.setHeader("Content-Disposition", "attachment; filename=reporte_diario.csv");
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.send(csv);
  } catch (err) {
    console.error("❌ Error en csvReporteDiario:", err);
    res.send("Error generando CSV.");
  }
};

exports.ticketProductos = async (req, res) => {
  try {
    const { inicio, fin } = obtenerRango(req, "hoy");
    const ventasNormalizadas = await cargarVentasRango(inicio.toDate(), fin.toDate(), null);
    const agrupados = agruparPorProducto(ventasNormalizadas);

    res.render("ticket_producto", {
      user: req.user,
      fechaCorte: new Date(),
      productos: agrupados
    });
  } catch (err) {
    console.error("❌ Error en ticketProductos:", err);
    res.send("Error generando ticket por producto.");
  }
};

exports.generarPDF = async (req, res) => {
  try {
    const { inicio, fin } = obtenerRango(req, "hoy");
    const emailUsuario = req.user ? req.user.email : null;
    const ventasNormalizadas = await cargarVentasRango(inicio.toDate(), fin.toDate(), emailUsuario);
    const totalVentas = ventasNormalizadas.reduce((acc, v) => acc + (v.total || 0), 0);
    const agrupados = agruparPorProducto(ventasNormalizadas);

    const Product = getProductModel();
    const productos = await Product.find();
    const { masVendidos } = productosMasMenosVendidos(ventasNormalizadas);
    const utilCat = utilidadPorCategoria(ventasNormalizadas, productos);
    const { totalPerdidas } = calcularPerdidasPorMermas(productos);
    const periodos = await ventasPorPeriodos();
    const comparativa = await compararPeriodos(inicio, fin);
    const productosStockCritico = stockCritico(productos);

    const doc = new PDFDocument({ margin: 40, size: "A4" });
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", 'inline; filename="reporte_diario.pdf"');
    doc.pipe(res);

    doc.fontSize(16).text("FRUTERÍA AHUACATL", { align: "center" });
    doc.moveDown(0.3);
    doc.fontSize(12).text("REPORTE DIARIO (CORTE POR USUARIO)", { align: "center" });
    doc.moveDown(1);

    const fechaStr = moment().format("DD/MM/YYYY HH:mm");
    const nombreUser = (req.user && (req.user.name || req.user.email)) || "ADMIN";

    doc.fontSize(10).text(`Fecha corte: ${fechaStr}`);
    doc.text(`Usuario: ${nombreUser}`);
    doc.text(`Total ventas (periodo): $ ${totalVentas.toFixed(2)}`);
    doc.moveDown(1);

    doc.fontSize(12).text("Resumen de ventas:", { underline: true });
    doc.moveDown(0.3);
    doc.fontSize(10).text(`Hoy:          $ ${periodos.dia.toFixed(2)}`);
    doc.text(`Últimos 7 días: $ ${periodos.semana.toFixed(2)}`);
    doc.text(`Este mes:       $ ${periodos.mes.toFixed(2)}`);
    doc.moveDown(1);

    doc.fontSize(12).text("Comparación con periodo anterior:", { underline: true });
    doc.moveDown(0.3);
    doc.fontSize(10).text(`Periodo actual:   $ ${comparativa.totalActual.toFixed(2)}`);
    doc.text(`Periodo anterior: $ ${comparativa.totalPrev.toFixed(2)}`);
    doc.text(`Diferencia:       $ ${comparativa.diferencia.toFixed(2)}`);
    doc.moveDown(1);

    doc.fontSize(12).text("Utilidad por categoría:", { underline: true });
    doc.moveDown(0.3);
    doc.fontSize(10);
    utilCat.forEach((c) => {
      doc.text(`${c.categoria}: venta $${c.venta.toFixed(2)} | compra $${c.compra.toFixed(2)} | ganancia $${c.ganancia.toFixed(2)}`);
    });
    doc.moveDown(1);

    doc.fontSize(12).text("Mermas y pérdidas:", { underline: true });
    doc.moveDown(0.3);
    doc.fontSize(10).text(`Pérdida total estimada por mermas: $ ${totalPerdidas.toFixed(2)}`);
    doc.moveDown(1);

    doc.fontSize(12).text("Productos con stock crítico:", { underline: true });
    doc.moveDown(0.3);
    doc.fontSize(10);
    productosStockCritico.slice(0, 20).forEach((p) => {
      doc.text(`${p.nombre} — stock ${p.stock} (mínimo ${p.minimo || 0})`);
    });
    doc.moveDown(1);

    doc.fontSize(12).text("Top productos más vendidos (kg):", { underline: true });
    doc.moveDown(0.3);
    doc.fontSize(10);
    masVendidos.slice(0, 10).forEach((p) => {
      doc.text(`${p.producto}: ${p.cantidad.toFixed(3)} kg`);
    });
    doc.moveDown(1);

    doc.fontSize(12).text("Detalle de productos vendidos:", { underline: true });
    doc.moveDown(0.5);
    doc.fontSize(10);
    agrupados.forEach((p) => {
      doc.text(`${p.producto} — ${p.unidades.toFixed(3)} kg ($ ${p.totalVenta.toFixed(2)})`);
    });

    doc.end();
  } catch (err) {
    console.error("❌ Error en generarPDF:", err);
    res.send("Error generando PDF.");
  }
};

exports.generarExcel = async (req, res) => {
  try {
    const { inicio, fin } = obtenerRango(req, "hoy");
    const emailUsuario = req.user ? req.user.email : null;
    const ventasNormalizadas = await cargarVentasRango(inicio.toDate(), fin.toDate(), emailUsuario);
    const agrupados = agruparPorProducto(ventasNormalizadas);

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Reporte Diario");

    sheet.columns = [
      { header: "Producto", key: "producto", width: 32 },
      { header: "Cantidad (kg)", key: "cantidad", width: 15 },
      { header: "Total Venta", key: "total", width: 18 }
    ];

    agrupados.forEach((p) => {
      sheet.addRow({ producto: p.producto, cantidad: p.unidades, total: p.totalVenta });
    });

    sheet.addRow({});
    const totalVentas = ventasNormalizadas.reduce((acc, v) => acc + (v.total || 0), 0);
    sheet.addRow({ producto: "TOTAL VENTAS", cantidad: "", total: totalVentas });

    res.setHeader("Content-Disposition", "attachment; filename=reporte_diario.xlsx");
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    await workbook.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error("❌ Error en generarExcel:", err);
    res.send("Error generando Excel.");
  }
};

exports.reporteDiario = async (req, res) => { req.query.periodo = "hoy"; return exports.verReportes(req, res); };
exports.reporteSemanal = async (req, res) => { req.query.periodo = "semana"; return exports.verReportes(req, res); };
exports.productoMasVendido = async (req, res) => { return exports.verReportes(req, res); };
exports.utilidades = async (req, res) => { return exports.verReportes(req, res); };
exports.stock = async (req, res) => { return exports.verReportes(req, res); };