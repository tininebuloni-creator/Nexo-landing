const { Request, Response } = require('express');
const { sequelize, Empresa, Campo, Lote, Producto, Operacion, MovimientoFinanciero } = require('../models');

// Carga automática del archivo JSON que creaste en la carpeta data
const datosDemo = require('../data/datosSemillaDemo.json');

/**
 * POST /api/trial/cargar-demostracion
 * Lee el archivo JSON e inyecta los datos semilla de forma dinámica y aislada.
 */
async function cargarDatosDemostracion(req, res) {
  // Iniciamos la transacción para proteger la base común contra escrituras parciales
  const t = await sequelize.transaction();

  try {
    // 1. Validar si ya se cargó la demo usando el CUIT del JSON
    const empresaExiste = await Empresa.findOne({ 
      where: { cuit: datosDemo.empresa_demo.cuit }, 
      transaction: t 
    });

    if (empresaExiste) {
      return res.status(400).json({ 
        status: 'error', 
        message: 'El establecimiento demostrativo ya se encuentra cargado en el sistema.' 
      });
    }

    // 2. Insertar los datos de la Empresa Demo
    const empresa = await Empresa.create({
      razon_social: datosDemo.empresa_demo.razon_social,
      cuit: datosDemo.empresa_demo.cuit,
      condicion_iva: datosDemo.empresa_demo.condicion_iva,
      renspa: datosDemo.empresa_demo.renspa
    }, { transaction: t });

    // 3. Recorrer e insertar Campos y sus respectivos Lotes
    for (const campoData of datosDemo.campos_y_lotes) {
      const nuevoCampo = await Campo.create({
        empresa_id: empresa.id,
        nombre: campoData.nombre,
        superficie_total_ha: campoData.superficie_total_ha
      }, { transaction: t });

      // Guardamos una relación temporal de IDs para vincular las operaciones más adelante
      const mapaLotes = {};

      for (const loteData of campoData.lotes) {
        const nuevoLote = await Lote.create({
          campo_id: nuevoCampo.id,
          nombre: loteData.nombre,
          superficie_ha: loteData.superficie_ha,
          aptitud: loteData.aptitud
        }, { transaction: t });
        
        // Mapeamos el ID viejo del JSON con el ID real autogenerado por tu base de datos
        mapaLotes[loteData.id_lote] = nuevoLote.id;
      }

      // 4. Mapear e insertar las Operaciones Agrícolas asociándolas a su lote real
      for (const opAgricola of datosDemo.operaciones_agricolas) {
        await Operacion.create({
          fecha: opAgricola.fecha,
          centro_de_costo: opAgricola.centro_de_costo, // 'CC_AGRICOLA'
          tipo_actividad: opAgricola.tipo_actividad,
          lote_id: mapaLotes[opAgricola.id_lote], // Vinculación limpia al lote agrícola
          cultivo: opAgricola.cultivo,
          detalle_insumos: JSON.stringify(opAgricola.insumos_utilizados),
          observaciones: opAgricola.observaciones
        }, { transaction: t });
      }

      // 5. Mapear e insertar las Operaciones Ganaderas (Rodeos/Sanidad/Ficsal)
      for (const opGanadera of datosDemo.operaciones_ganaderas) {
        await Operacion.create({
          fecha: opGanadera.fecha,
          centro_de_costo: opGanadera.centro_de_costo, // 'CC_GANADERO'
          tipo_actividad: opGanadera.tipo_actividad,
          lote_id: mapaLotes[102], // Vinculación manual o dinámica al lote ganadero de la demo (ID 102)
          cultivo: null,
          detalle_insumos: JSON.stringify(opGanadera.insumos_utilizados),
          observaciones: `${opGanadera.detalle} - Rodeo: ${opGanadera.id_rodeo}`,
          estado_fiscal: opGanadera.estado_sanitario_senasa
        }, { transaction: t });
      }
    }

    // 6. Insertar de forma masiva los Productos del Inventario General
    const productosFormateados = datosDemo.inventario_general.map(p => ({
      id_interno: p.id_producto,
      producto: p.producto,
      categoria: p.categoria,
      stock: p.stock_actual,
      unidad: p.unidad,
      costo_usd: p.costo_unitario_usd || null,
      costo_ars: p.costo_unitario_ars || null
    }));
    await Producto.bulkCreate(productosFormateados, { transaction: t });

    // 7. Insertar de forma masiva los Movimientos Financieros (Caja y Bancos separados)
    const movimientosFormateados = datosDemo.movimientos_financieros.map(m => ({
      fecha: m.fecha,
      concepto: m.concepto,
      tipo: m.tipo,
      cuenta: m.cuenta,
      centro_de_costo: m.centro_de_costo, // Clasificación estricta CC_AGRICOLA / CC_GANADERO
      importe_ars: m.importe_ars,
      origen_fiscal: m.origen_fiscal
    }));
    await MovimientoFinanciero.bulkCreate(movimientosFormateados, { transaction: t });

    // Si todo el recorrido del JSON fue exitoso y sin errores, consolidamos en la BD común
    await t.commit();

    return res.status(201).json({
      status: 'success',
      message: 'Establecimiento mixto de prueba cargado correctamente. Datos agrícolas y ganaderos aislados con éxito.'
    });

  } catch (error) {
    // Si algo falla en cualquier punto, se ejecuta un rollback total y la BD queda limpia
    await t.rollback();
    console.error("Error crítico durante la carga de datos demo:", error);
    return res.status(500).json({
      status: 'error',
      message: 'Hubo un problema al procesar el archivo de datos semilla.',
      error: error.message
    });
  }
}

module.exports = { cargarDatosDemostracion };
