-- =====================================================================
-- QASO SYSTEM · Migración 010 · Pronóstico de demanda y pedido sugerido
--
-- El pronóstico no se guarda: se calcula con los movimientos cada vez que se
-- consulta (como el stock). Esta migración solo agrega lo que el pedido
-- sugerido necesita recordar:
--   1. los parámetros de reposición de cada empresa: el nivel de servicio
--      buscado (95 % = de cada 100 unidades pedidas, 95 se atienden con stock)
--      y cada cuántos días se revisa el inventario para pedir;
--   2. los días de entrega acordados con cada proveedor (opcional): se usan
--      mientras no haya órdenes recibidas para medir el tiempo real;
--   3. de dónde salió cada orden de compra (escrita a mano o creada desde el
--      pedido sugerido), para medir cuánto se usa el pedido sugerido;
--   4. un índice para sumar rápido las salidas por producto y semana.
-- =====================================================================

-- 1. Parámetros de reposición de la empresa
ALTER TABLE empresas
  ADD COLUMN nivel_servicio  DECIMAL(4,1)      NOT NULL DEFAULT 95.0,
  ADD COLUMN dias_revision   SMALLINT UNSIGNED NOT NULL DEFAULT 7,
  ADD CONSTRAINT ck_emp_nivel_servicio CHECK (nivel_servicio BETWEEN 50.0 AND 99.9),
  ADD CONSTRAINT ck_emp_dias_revision  CHECK (dias_revision BETWEEN 1 AND 90);

-- 2. Días de entrega acordados con el proveedor (vacío = no se sabe)
ALTER TABLE proveedores
  ADD COLUMN dias_entrega SMALLINT UNSIGNED NULL,
  ADD CONSTRAINT ck_prv_dias_entrega CHECK (dias_entrega IS NULL OR dias_entrega <= 365);

-- 3. Origen de la orden de compra (las que ya existían quedan como MANUAL)
ALTER TABLE ordenes_compra
  ADD COLUMN origen ENUM('MANUAL','PEDIDO_SUGERIDO') NOT NULL DEFAULT 'MANUAL';

DELIMITER //
-- El origen de una orden no cambia después de crearla
CREATE TRIGGER oc_origen_fijo BEFORE UPDATE ON ordenes_compra FOR EACH ROW FOLLOWS oc_valida_cambio
BEGIN
  IF NOT (NEW.origen <=> OLD.origen) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'El origen de una orden de compra no se puede cambiar';
  END IF;
END//
DELIMITER ;

-- 4. Salidas por empresa, tipo y fecha, con el producto y la cantidad en el mismo índice:
--    la suma semanal de las ventas se resuelve sin leer la tabla.
ALTER TABLE movimientos
  ADD INDEX ix_mov_tipo_fecha (id_empresa, tipo, fecha, id_producto, cantidad);
