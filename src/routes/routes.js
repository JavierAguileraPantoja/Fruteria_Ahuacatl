// src/routes/routes.js
// =======================================================
// SISTEMA FRUTERÍA AHUACATL — AHUACATL
// =======================================================

const express = require("express");
const router = express.Router();
const path = require("path");
const fs = require("fs");
const cloudinary = require('cloudinary').v2;
const { CloudinaryStorage } = require('multer-storage-cloudinary');

// Utils
const multer = require("multer");
const passport = require("passport");
const mongoose = require("mongoose");
const { localConnection } = require("../databases/mongoPrincipal");

// Middlewares
const {
  isAuthenticated,
  isAdmin,
  isVendedor,
  isBodeguero,
  isAdminOrBodeguero
} = require("../middlewares/authRoles");

const ProductMongoLocalFix =
  localConnection.models.ProductMongoLocalFix ||
  localConnection.model(
    "ProductMongoLocalFix",
    new mongoose.Schema({}, { strict: false, collection: "products" })
  );

//  Estado de internet para saber si estamos ONLINE/OFFLINE
const { getEstadoInternet } = require("../databases/mongoPrincipal");

// Modelos dinámicos
const { getUserModel } = require("../models/users");
const { getProductModel, ProductMongoLocal, ProductSQLite } = require("../models/product");

const {
  getVentaModel,
  VentaMongo,
  VentaSQLite,
  VentaDetalleSQLite
} = require("../models/venta");

const reportes = require("../models/reportesController");


const solicitudesManager =
  require("../utils/solicitudesManager");

// Configuración para el almacen online de las imagenes 
// 2. CONFIGURAR CLOUDINARY
cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET
});

// 3. CONFIGURAR STORAGE PARA CLOUDINARY
const storage = new CloudinaryStorage({
  cloudinary: cloudinary,
  params: {
    folder: 'fruteria_ahuacatl', // Nombre de carpeta en tu cuenta de Cloudinary
    allowed_formats: ['jpg', 'png', 'jpeg'],
  },
});

const upload = multer({ storage }).single("image");





//Registro de clientes


// BLOQUEA CACHÉ EN TODAS LAS VISTAS
router.use((req, res, next) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("Expires", "0");
  next();
});


// =======================================================
//  MOSTRAR FORMULARIO DE REGISTRO
// =======================================================
router.get("/signup", (req, res) => {
  res.render("signup", { user: req.user || null });
});


// =======================================================
//  RUTA PRINCIPAL
// =======================================================
router.get("/", isAuthenticated, (req, res) => {
  res.render("index", {
    title: "Dashboard Principal",
    user: req.user,
    message: req.session.message
  });
  req.session.message = null;
});

// =======================================================
//  PERFIL
// =======================================================
router.get("/profile", isAuthenticated, (req, res) => {
  res.render("profile", {
    title: "Mi Perfil",
    user: req.user
  });
});

// =======================================================
//  CRUD USUARIOS
// =======================================================
// =======================================================
//  CRUD USUARIOS
// =======================================================
router.get("/users_list", isAdmin, async (req, res) => {
  try {
    const User = getUserModel();

    // Solo usuarios activos
    const users = await User.find({
      activo: { $ne: false }
    });

    res.render("users", {
      title: "Lista de Usuarios",
      users,
      user: req.user,
      message: req.session.message
    });

    req.session.message = null;

  } catch (err) {
    console.error("❌ Error cargando usuarios:", err);

    res.render("users", {
      title: "Lista de Usuarios",
      users: [],
      user: req.user,
      message: {
        type: "danger",
        message: "Error al cargar usuarios"
      }
    });
  }
});


router.get("/add", isAdmin, (req, res) => {
  res.render("add_users", {
    title: "Agregar Usuario",
    user: req.user
  });
});

router.post("/add", isAdmin, upload, async (req, res) => {
  try {
    const User = getUserModel();
    const hashedPassword = await User.encryptPassword(req.body.password);

    const imageUrl = req.file ? req.file.path : "default.png";

    const user = new User({
      name: req.body.name,
      email: req.body.email,
      phone: req.body.phone,
      password: hashedPassword,
      image: imageUrl,
      role: req.body.role
    });

    await user.save();

    req.session.message = {
      type: "success",
      message: "Usuario creado correctamente."
    };

    res.redirect("/users_list");
  } catch (err) {
    console.log(err);
    res.json({ message: err.message });
  }
});

router.get("/edit/:id", isAdmin, async (req, res) => {
  try {
    const User = getUserModel();
    const user = await User.findById(req.params.id);
    res.render("edit_users", { title: "Editar Usuario", user });
  } catch {
    res.redirect("/users_list");
  }
});



router.post("/update/:id", isAdmin, upload, async (req, res) => {
  try {
    const User = getUserModel();
    const id = req.params.id;
    const actual = await User.findById(id);

    if (!actual) {
      req.session.message = {
        type: "danger",
        message: "Usuario no encontrado."
      };
      return res.redirect("/users_list");
    }

    const oldImage = req.body.old_image || actual.image;
    const newImage = req.file ? req.file.path : oldImage;

    if (req.file && oldImage && !oldImage.startsWith("http") && oldImage !== "default.png") {
      try {
        fs.unlinkSync(path.join(__dirname, "..", "Uploads", oldImage));
      } catch {}
    }

    const updateData = {
      name: req.body.name,
      email: req.body.email,
      phone: req.body.phone,
      image: newImage,
      role: req.body.role || actual.role
    };

    const rawPassword = Array.isArray(req.body.password)
      ? req.body.password.find((v) => typeof v === "string" && v.trim() !== "")
      : req.body.password;

    if (rawPassword && rawPassword.trim() !== "") {
      updateData.password = await User.encryptPassword(rawPassword.trim());
    }

    await User.findByIdAndUpdate(id, updateData);

    req.session.message = {
      type: "success",
      message: "Usuario actualizado correctamente."
    };

    res.redirect("/users_list");
  } catch (err) {
    console.error("❌ Error actualizando usuario:", err);
    req.session.message = {
      type: "danger",
      message: "No se pudo actualizar el usuario."
    };
    res.redirect("/users_list");
  }
});

router.get("/delete/:id", isAdmin, async (req, res) => {
  try {

    const User = getUserModel();

    console.log("\n==============================");
    console.log("🗑️ INICIO DELETE USUARIO");
    console.log("==============================");

    console.log("🗑️ ID recibido:", req.params.id);
    console.log("🗑️ Modelo utilizado:", User.modelName);

    const antes = await User.findById(req.params.id);

    console.log(
      "🗑️ Usuario encontrado antes:",
      antes
        ? {
            email: antes.email,
            name: antes.name,
            activo: antes.activo
          }
        : null
    );

    const result = await User.findByIdAndUpdate(
      req.params.id,
      {
        activo: false
      },
      {
        new: true
      }
    );

    console.log(
      "🗑️ Resultado después del update:",
      result
        ? {
            email: result.email,
            name: result.name,
            activo: result.activo
          }
        : null
    );

    console.log("==============================");
    console.log("🗑️ FIN DELETE USUARIO");
    console.log("==============================\n");

    if (!result) {
      req.session.message = {
        type: "danger",
        message: "Usuario no encontrado."
      };

      return res.redirect("/users_list");
    }

    req.session.message = {
      type: "success",
      message: "Usuario desactivado correctamente."
    };

    res.redirect("/users_list");

  } catch (err) {
    console.error("❌ Error desactivando usuario:", err);
    res.redirect("/users_list");
  }
});

// =======================================================
//  GESTIÓN DE CLIENTES
// =======================================================
router.get("/clientes", isAdmin, async (req, res) => {
  try {
    // Importamos el modelo dinámico que creamos
    const { getClientModel } = require("../models/client");
    const Client = getClientModel();

    // Buscamos todos los clientes y los ordenamos por nombre
    const clients = await Client.find().sort({ _id: 1 });

    res.render("clientes", {
      title: "Lista de Clientes",
      clients,
      user: req.user,
      message: req.session.message
    });

    req.session.message = null; // Limpiamos mensajes después de mostrar
  } catch (err) {
    console.error("❌ Error al cargar clientes:", err);
    res.redirect("/");
  }
});

// 1. CREAR CLIENTE
router.post("/clientes/crear", isAdmin, async (req, res) => {
  try {
    const { getClientModel } = require("../models/client");
    const Client = getClientModel();
    const { name, phone, address, type } = req.body;

    await Client.create({ name, phone, address, type });
    req.session.message = { type: "success", message: "Cliente registrado correctamente." };
  } catch (err) {
    console.error("❌ Error creando cliente:", err);
    req.session.message = { type: "danger", message: "Error al registrar el cliente." };
  }
  res.redirect("/clientes");
});

// 2. EDITAR CLIENTE
router.post("/clientes/:id/editar", isAdmin, async (req, res) => {
  try {
    const { getClientModel } = require("../models/client");
    const Client = getClientModel();
    const { name, phone, address, type } = req.body;

    await Client.findByIdAndUpdate(req.params.id, { name, phone, address, type });
    req.session.message = { type: "success", message: "Cliente actualizado correctamente." };
  } catch (err) {
    console.error("❌ Error editando cliente:", err);
    req.session.message = { type: "danger", message: "Error al actualizar el cliente." };
  }
  res.redirect("/clientes");
});

// 3. ELIMINAR CLIENTE
router.post("/clientes/:id/eliminar", isAdmin, async (req, res) => {
  try {
    const { getClientModel } = require("../models/client");
    const Client = getClientModel();

    await Client.findByIdAndDelete(req.params.id);
    req.session.message = { type: "success", message: "Cliente eliminado correctamente." };
  } catch (err) {
    console.error("❌ Error eliminando cliente:", err);
    req.session.message = { type: "danger", message: "Error al eliminar el cliente." };
  }
  res.redirect("/clientes");
});

// =======================================================
//  AUTENTICACIÓN
// =======================================================
router.get("/signin", (req, res) =>
  res.render("signin", { title: "Iniciar sesión" })
);

router.post("/signin", (req, res, next) => {
  passport.authenticate("local-signin", (err, user) => {
    if (err) return next(err);
    if (!user) return res.redirect("/signin");

    req.logIn(user, (err) => {
      if (err) return next(err);

      if (user.role === "vendedor") return res.redirect("/ventas");
      if (user.role === "bodeguero") return res.redirect("/productos");

      return res.redirect("/");
    });
  })(req, res, next);
});

router.get("/logout", (req, res) => {
  req.logout(() => {});
  res.redirect("/signin");
});

// =======================================================
//  VENTAS (ONLINE + OFFLINE AUTOMÁTICO)
// =======================================================
router.get("/ventas", isVendedor, async (req, res) => {
  try {
    const Product = getProductModel();
    const productos = await Product.find().sort({ nombre: 1 });

    res.render("ventas", {
      title: "Punto de Venta",
      user: req.user,
      productos,
      message: req.session.message
    });

    req.session.message = null;
  } catch (err) {
    console.log(err);
    res.render("ventas", {
      title: "Punto de Venta",
      user: req.user,
      productos: [],
      message: { type: "danger", message: "Error cargando productos." }
    });
  }
});

// ✔ Lógica de precios (por tipo de cliente y kg)
function determinarPrecioBackend(precioBase, cantidad, tipoCliente) {
  const kg = parseFloat(cantidad) || 0;

  if (kg >= 20) return precioBase * 0.85;     // mayoreo por cantidad
  if (kg >= 10) return precioBase * 0.90;     // pre-mayoreo por cantidad
  if (tipoCliente === "mayoreo") return precioBase * 0.85;
  if (tipoCliente === "pre-mayoreo") return precioBase * 0.90;

  return precioBase;
}




// =======================================================
//  ZONA CRÍTICA: REGISTRO DE VENTA (CON DIRECCIÓN)
// =======================================================
router.post("/ventas", isVendedor, async (req, res) => {
  try {
    // 1. Recibimos clienteDireccion desde req.body
    let { tipoCliente, clienteNombre, clienteTelefono, clienteDireccion, carrito } = req.body;

    let items = [];
    try {
      items = JSON.parse(carrito || "[]");
    } catch {}
    console.log("🛒 ITEMS RECIBIDOS DEL CARRITO:", JSON.stringify(items, null, 2));

    if (!items.length) {
      req.session.message = {
        type: "danger",
        message: "No hay productos en la venta."
      };
      return res.redirect("/ventas");
    }

    const Product = getProductModel();
    const Venta = getVentaModel();
    const online = getEstadoInternet();

    const ids = items.map((i) => i.productId);
    const productosDB = await Product.find({ _id: { $in: ids } });

    const mapaProductos = {};
    productosDB.forEach(
      (p) => (mapaProductos[p._id.toString()] = p)
    );

    let mensajeStock = null;

    // VALIDACIÓN DE STOCK GLOBAL
    for (const item of items) {
      const prod = mapaProductos[item.productId];
      if (!prod) {
        req.session.message = {
          type: "danger",
          message: "Producto no encontrado."
        };
        return res.redirect("/ventas");
      }

      const cantidad = parseFloat(item.cantidad);

      if (prod.stock < cantidad) {
        req.session.message = {
          type: "danger",
          message: `❌ Stock insuficiente para ${prod.nombre}. Disponible: ${prod.stock} ${prod.unidad}`
        };
        return res.redirect("/ventas");
      }

      if (!mensajeStock && prod.stock - cantidad <= 10) {
        mensajeStock = {
          type: "warning",
          message: `⚠️ Atención: ${prod.nombre} está por agotarse.`
        };
      }
    }

    if (mensajeStock) req.session.message = mensajeStock;

        // PROCESAR ITEMS
        let total = 0;
        let gananciaTotalVenta = 0;

        const itemsProcesados = items.map((i) => {
          const p = mapaProductos[i.productId];
          const cantidad = parseFloat(i.cantidad);

          const precioEnviadoItem = i.precioUnitario ?? i.precio ?? i.precioVenta ?? i.precio_unitario ?? i.precioCalculado ?? i.unitPrice;

          let precioUnitario;
          if (precioEnviadoItem !== undefined && precioEnviadoItem !== null && !isNaN(parseFloat(precioEnviadoItem))) {
            precioUnitario = parseFloat(precioEnviadoItem);
          } else {
            const basePrice = p.precio_actual && p.precio_actual > 0 ? p.precio_actual : p.precio_venta;
            precioUnitario = determinarPrecioBackend(basePrice, cantidad, tipoCliente);
          }

          // 👇 CÁLCULO DE COSTO Y GANANCIA
          const costoEnviado = i.costoBase ?? i.costo ?? i.precio_compra;
          const costoUnitario = (costoEnviado !== undefined && !isNaN(parseFloat(costoEnviado))) 
            ? parseFloat(costoEnviado) : (p.precio_compra || 0); 

          const subtotal = precioUnitario * cantidad;
          const gananciaItem = (precioUnitario - costoUnitario) * cantidad; 

          total += subtotal;
          gananciaTotalVenta += gananciaItem;

          return {
            productId: p._id,
            nombre: p.nombre,
            cantidad,
            unidad: p.unidad,
            costoUnitario, 
            precioUnitario,
            subtotal,
            ganancia: gananciaItem 
          };
        });    
    // REGISTRO/ACTUALIZACIÓN DE CLIENTE
    if (clienteTelefono) {
        const { getClientModel } = require("../models/client");
        const Client = getClientModel(); 

        await Client.findOneAndUpdate(
            { phone: clienteTelefono }, 
            { 
                name: clienteNombre || "Cliente General", 
                $inc: { totalSpent: total },
                lastPurchase: new Date() 
            }, 
            { upsert: true }
        );
        console.log("✅ Cliente procesado en la base de datos.");
    }    

    // BLOQUE OFICIAL — FIFO + SQLite + Mongo Local
    for (let item of itemsProcesados) {
      const p = mapaProductos[item.productId.toString()];
      let cantidad = item.cantidad;

      if (
        (p.stock_precio_viejo == null && p.stock_precio_nuevo == null) ||
        (p.stock > 0 && (p.stock_precio_viejo + p.stock_precio_nuevo) === 0)
      ) {
        p.stock_precio_viejo = p.stock;
        p.stock_precio_nuevo = 0;

        if (!p.precio_actual || p.precio_actual <= 0)
          p.precio_actual = p.precio_venta;

        if (!p.precio_viejo || p.precio_viejo <= 0)
          p.precio_viejo = p.precio_actual;

        if (!p.precio_nuevo || p.precio_nuevo <= 0)
          p.precio_nuevo = p.precio_actual;
      }

      if (p.stock_precio_viejo == null) p.stock_precio_viejo = 0;
      if (p.stock_precio_nuevo == null) p.stock_precio_nuevo = 0;

      if (p.stock_precio_viejo > 0) {
        const desdeViejo = Math.min(p.stock_precio_viejo, cantidad);
        p.stock_precio_viejo -= desdeViejo;
        cantidad -= desdeViejo;
      }

      if (cantidad > 0 && p.stock_precio_nuevo > 0) {
        const desdeNuevo = Math.min(p.stock_precio_nuevo, cantidad);
        p.stock_precio_nuevo -= desdeNuevo;
        cantidad -= desdeNuevo;
      }

      p.stock = (p.stock_precio_viejo || 0) + (p.stock_precio_nuevo || 0);

      if (p.stock_precio_viejo <= 0 && p.stock_precio_nuevo > 0) {
        p.precio_actual = p.precio_nuevo;
        p.precio_viejo = p.precio_nuevo;

        if (p.precio_compra_pendiente && p.precio_compra_pendiente > 0) {
          p.precio_compra = p.precio_compra_pendiente;
          p.precio_compra_pendiente = 0;
        }
      }
      
      try {
        await ProductSQLite.upsert(p.toObject()); 
        console.log("📦 Bodega SQLite actualizada nativamente:", p.nombre, p.stock);
      } catch (err) {
        console.log("❌ Error SQLite (UPSERT Nativo):", err.message);
      }

      await p.save();
      
      if (online && localConnection.readyState === 1) {
        try {
          await ProductMongoLocalFix.updateOne(
            { id_global: p.id_global },
            {
              $set: {
                stock: p.stock,
                stock_precio_viejo: p.stock_precio_viejo,
                stock_precio_nuevo: p.stock_precio_nuevo,
                precio_actual: p.precio_actual,
                precio_viejo: p.precio_viejo,
                precio_nuevo: p.precio_nuevo,
                precio_compra: p.precio_compra,
                precio_venta: p.precio_venta,
                precio_compra_pendiente: p.precio_compra_pendiente,
                updatedAt: new Date()
              }
            },
            { upsert: false }
          );

          console.log("✅ LOCAL actualizado FORZADO:", p.nombre, p.stock);
        } catch (err) {
          console.log("❌ Error actualizando LOCAL:", err.message);
        }
      }
    }

    // GUARDAR VENTA (Guardamos clienteDireccion)
    const venta = new Venta({
      tipoCliente,
      clienteNombre,
      clienteTelefono,
      clienteDireccion: clienteDireccion || "Venta en mostrador",
      items: itemsProcesados,
      total,
      gananciaTotal: gananciaTotalVenta,
      estado: "impresa",
      creadoPor: req.user.name || req.user.email,
      creadoEn: new Date()
    });

    await venta.save();

    // COPIA EN SQLITE
    try {
      const vSQLite = await VentaSQLite.create({
        tipoCliente,
        clienteNombre,
        clienteTelefono,
        total,
        estado: "impresa",
        creadoPor: req.user.nombre || req.user.name,
        creadoEn: new Date()
      });

      for (const item of itemsProcesados) {
        await VentaDetalleSQLite.create({
          ventaId: vSQLite.id,
          productId: item.productId.toString(),
          nombre: item.nombre,
          cantidad: item.cantidad,
          unidad: item.unidad,
          costoUnitario: item.costoUnitario,
          precioUnitario: item.precioUnitario,
          subtotal: item.subtotal,
          ganancia: item.ganancia
        });
      }
    } catch (err) {
      console.log("❌ Error SQLite venta:", err.message);
    }

    return res.redirect(`/ventas/ticket/${venta._id}`);
  } catch (err) {
    console.log(err);
    req.session.message = {
      type: "danger",
      message: "Error al registrar venta"
    };
    res.redirect("/ventas");
  }
});

// Mostrar ticket
router.get("/ventas/ticket/:id", isVendedor, async (req, res) => {
  try {
    const Venta = getVentaModel();
    const venta = await Venta.findById(req.params.id);

    if (!venta) return res.send("Venta no encontrada");

    res.render("ticket_venta", { venta });
  } catch {
    res.send("Error cargando ticket");
  }
});

// =======================================================
// PRODUCTOS (importamos el router ya final)
// =======================================================
router.use("/", require("./products"));




//==========================================================
// SOLICITUDES DE COMPRA
//===========================================================
router.get("/solicitudes", isAuthenticated,async (req, res) => {
    try {
      let solicitudes;
      if (req.user.role === "administrador" || req.user.role === "dueno") {
        solicitudes =
          await solicitudesManager
            .obtenerSolicitudes();
      } else {
        solicitudes = await solicitudesManager
            .obtenerMisSolicitudes(
              req.user._id
            );
      }
      res.render("solicitudes", {
        title: "Solicitudes de Compra",
        user: req.user,
        solicitudes,
        message: req.session.message
      });

      req.session.message = null;
    } catch (error) {
      console.error(error);
      res.send("Error cargando solicitudes.");
    }
  }
);

//==========================================================
// CREAR SOLICITUD DE COMPRA
//===========================================================
router.post("/solicitudes", isAuthenticated, async (req, res) => {

  try {

    const {
      categoria,
      concepto,
      montoEstimado,
      justificacion
    } = req.body;

    await solicitudesManager.crearSolicitud(
      req.user,
      {
        categoria,
        concepto,
        montoEstimado,
        justificacion
      }
    );

    req.session.message = {
      type: "success",
      message: "Solicitud creada correctamente."
    };

    res.redirect("/solicitudes");

  } catch (error) {

    console.error(
      "❌ Error creando solicitud:",
      error
    );

    req.session.message = {
      type: "danger",
      message: "Error creando la solicitud."
    };

    res.redirect("/solicitudes");

  }

});


//==========================================================
// APROBAR SOLICITUD
//==========================================================
router.post(
  "/solicitudes/:id/aprobar",
  isAuthenticated,
  async (req,res) => {

    try {

      await solicitudesManager.aprobarSolicitud(
        req.params.id,
        req.user
      );

      req.session.message = {
        type: "success",
        message: "Solicitud aprobada correctamente."
      };


      res.redirect("/solicitudes");

    } catch(error){

      console.error(error);

      req.session.message = {
        type: "danger",
        message: error.message
      };

      res.redirect("/solicitudes");

    }

  }
);

//==========================================================
// RECHAZAR SOLICITUD
//==========================================================
router.post(
  "/solicitudes/:id/rechazar",
  isAuthenticated,
  async (req,res) => {

    try {

      await solicitudesManager.rechazarSolicitud(
        req.params.id,
        req.user
      );

      req.session.message = {
        type: "warning",
        message: "Solicitud rechazada."
      };

      res.redirect("/solicitudes");

    } catch(error){

      console.error(error);

      req.session.message = {
        type: "danger",
        message: error.message
      };

      res.redirect("/solicitudes");

    }

  }
);

//==========================================================
// APROBAR SOLICITUD
//==========================================================
router.post(
  "/solicitudes/:id/aprobar",
  isAuthenticated,
  async (req, res) => {

    try {

      await solicitudesManager.aprobarSolicitud(
        req.params.id,
        req.user
      );

      req.session.message = {
        type: "success",
        message: "Solicitud aprobada."
      };

      res.redirect("/solicitudes");

    } catch (error) {

      console.error(error);

      req.session.message = {
        type: "danger",
        message: error.message
      };

      res.redirect("/solicitudes");
    }
  }
);
//==========================================================
// RECHAZAR SOLICITUD
//==========================================================
router.post(
  "/solicitudes/:id/rechazar",
  isAuthenticated,
  async (req, res) => {

    try {

      await solicitudesManager.rechazarSolicitud(
        req.params.id,
        req.user
      );

      req.session.message = {
        type: "warning",
        message: "Solicitud rechazada."
      };

      res.redirect("/solicitudes");

    } catch (error) {

      console.error(error);

      req.session.message = {
        type: "danger",
        message: error.message
      };

      res.redirect("/solicitudes");
    }
  }
);




// REPORTES
router.get("/reportes", isAdmin, async (req, res) => {
  try {
    await reportes.verReportes(req, res);
  } catch (err) {
    console.error("❌ Error en /reportes:", err);
    req.session.message = {
      type: "danger",
      message: "Error al cargar reportes."
    };
    res.redirect("/");
  }
});
router.get("/reportes/stock/ticket", isAdmin, async (req, res) => {
  try {
    const Product = getProductModel();
    const productos = await Product.find().sort({ nombre: 1 });

    const bajos = productos.filter(p => p.stock <= (p.minimo || 0));

    res.render("ticket_stock", {
      title: "Ticket de Stock para Surtir",
      user: req.user,
      productos: bajos
    });

  } catch (err) {
    console.log("❌ Error generando ticket de stock:", err.message);
    res.send("Error generando ticket de stock.");
  }
});

// Ticket por producto (kilos vendidos)
router.get(
  "/reportes/productos/ticket",
  isAuthenticated,
  reportes.ticketProductos   // 👈 usamos el controller
);


// =======================================================
// REDIRECCIÓN SEGURA A WHATSAPP
// =======================================================
router.get("/whatsapp/enviar", (req, res) => {
    const telefono = "524451581765";  // Tu número
    const mensaje = encodeURIComponent(req.query.mensaje || "Reporte Ahuacatl");

    const link = `https://web.whatsapp.com/send?phone=${telefono}&text=${mensaje}`;

    res.render("whatsapp_redirect", { link });
});





router.get("/reportes/diario/ticket", isAdmin, reportes.ticketReporteDiario);
router.get("/reportes/diario/csv",    isAdmin, reportes.csvReporteDiario);

router.get("/reportes/diario",            isAdmin, reportes.reporteDiario);

router.get("/reportes/diario/usuario", isAdmin, reportes.reporteDiarioUsuario);

router.get("/reportes/semanal",           isAdmin, reportes.reporteSemanal);
router.get("/reportes/producto-mas-vendido", isAdmin, reportes.productoMasVendido);
router.get("/reportes/utilidades",        isAdmin, reportes.utilidades);
router.get("/reportes/stock",             isAdmin, reportes.stock);

router.get("/reportes/pdf",   isAdmin, reportes.generarPDF);
router.get("/reportes/excel", isAdmin, reportes.generarExcel);


// =======================================================
// EXPORT
// =======================================================

// =======================================================
// UTILIDAD TEMPORAL: RECREAR PRODUCTO EN LOCAL DESDE ATLAS
// =======================================================
router.get("/fix/missing-product/:id_global", async (req, res) => {
  try {
    const { id_global } = req.params;

    const Product = getProductModel();        // ATLAS
    const localModel = ProductMongoLocal;     // LOCAL (docker)

    const p = await Product.findOne({ id_global });

    if (!p) return res.send("No existe en Atlas.");

    const plain = p.toObject();
    delete plain._id;
    plain.updatedAt = new Date();

    // YA NO CREA NADA NUEVO
    // SOLO ACTUALIZA PRODUCTOS QUE YA EXISTEN
    const result = await localModel.updateOne(
      { id_global },
      { $set: plain },
      { upsert: false }
    );

    if (result.matchedCount === 0)
      return res.send("❌ No existía en Local. No se recreó (upsert bloqueado).");

    res.send("Producto restaurado en Local ✔️");
  } catch (err) {
    res.send("Error: " + err.message);
  }
});
//========================================================================================
// seleccionar_usuario_corte
//========================================================================================
router.get(
  "/reportes/diario/seleccionar",
  isAdmin,
  reportes.seleccionarUsuarioCorte
);



module.exports = router;
