-- 1. Estado CERRADA y quién envió, cerró o anuló la orden, cuándo y por qué
ALTER TABLE ordenes_compra
  MODIFY COLUMN estado ENUM('BORRADOR','ENVIADA','PARCIAL','RECIBIDA','CERRADA','ANULADA') NOT NULL DEFAULT 'BORRADOR',
  ADD COLUMN id_usuario_envia   INT UNSIGNED NULL,
  ADD COLUMN enviado_en         DATETIME     NULL,
  ADD COLUMN id_usuario_cierra  INT UNSIGNED NULL,
  ADD COLUMN cerrado_en         DATETIME     NULL,
  ADD COLUMN motivo_cierre      VARCHAR(250) NULL,
  ADD COLUMN id_usuario_anula   INT UNSIGNED NULL,
  ADD COLUMN anulado_en         DATETIME     NULL,
  ADD COLUMN motivo_anulacion   VARCHAR(250) NULL;

-- Las órdenes que ya existían fuera de BORRADOR se consideran enviadas por quien las creó,
-- y las ya anuladas, anuladas por él mismo, para que cumplan las reglas de abajo
UPDATE ordenes_compra
   SET id_usuario_envia = id_usuario, enviado_en = creado_en
 WHERE estado NOT IN ('BORRADOR','ANULADA') AND enviado_en IS NULL;
UPDATE ordenes_compra
   SET id_usuario_anula = id_usuario, anulado_en = creado_en, motivo_anulacion = 'Anulada antes de la migración 007'
 WHERE estado = 'ANULADA' AND anulado_en IS NULL;

ALTER TABLE ordenes_compra
  ADD CONSTRAINT fk_oc_envia   FOREIGN KEY (id_empresa, id_usuario_envia)  REFERENCES usuarios (id_empresa, id_usuario),
  ADD CONSTRAINT fk_oc_cierra  FOREIGN KEY (id_empresa, id_usuario_cierra) REFERENCES usuarios (id_empresa, id_usuario),
  ADD CONSTRAINT fk_oc_anula   FOREIGN KEY (id_empresa, id_usuario_anula)  REFERENCES usuarios (id_empresa, id_usuario),
  -- Un BORRADOR no se ha enviado; las demás (salvo una anulada desde el borrador) sí
  ADD CONSTRAINT ck_oc_enviada CHECK (estado = 'ANULADA' OR ((estado = 'BORRADOR') = (enviado_en IS NULL))),
  ADD CONSTRAINT ck_oc_cerrada CHECK ((estado = 'CERRADA') = (cerrado_en IS NOT NULL)),
  ADD CONSTRAINT ck_oc_motivo_cierre CHECK (estado <> 'CERRADA'
                                            OR (motivo_cierre IS NOT NULL AND CHAR_LENGTH(TRIM(motivo_cierre)) >= 5)),
  ADD CONSTRAINT ck_oc_anulada CHECK ((estado = 'ANULADA') = (anulado_en IS NOT NULL)),
  ADD CONSTRAINT ck_oc_motivo_anulacion CHECK (estado <> 'ANULADA'
                                               OR (motivo_anulacion IS NOT NULL AND CHAR_LENGTH(TRIM(motivo_anulacion)) >= 5));

DELIMITER //
-- 2. Una orden solo avanza por los estados permitidos.
--    Su número, empresa y autor no cambian nunca; sus datos, solo mientras está en BORRADOR.
CREATE TRIGGER oc_valida_cambio BEFORE UPDATE ON ordenes_compra FOR EACH ROW
BEGIN
  IF OLD.estado IN ('RECIBIDA','CERRADA','ANULADA') THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Una orden de compra recibida, cerrada o anulada no se puede modificar';
  END IF;
  IF NOT (NEW.id_orden <=> OLD.id_orden AND NEW.id_empresa <=> OLD.id_empresa AND NEW.numero <=> OLD.numero
          AND NEW.id_usuario <=> OLD.id_usuario AND NEW.creado_en <=> OLD.creado_en) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'El número y el autor de una orden de compra no se pueden cambiar';
  END IF;
  IF OLD.estado <> 'BORRADOR'
     AND NOT (NEW.id_proveedor <=> OLD.id_proveedor AND NEW.id_bodega <=> OLD.id_bodega AND NEW.fecha <=> OLD.fecha
              AND NEW.fecha_esperada <=> OLD.fecha_esperada AND NEW.observaciones <=> OLD.observaciones
              AND NEW.id_usuario_envia <=> OLD.id_usuario_envia AND NEW.enviado_en <=> OLD.enviado_en) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Una orden de compra enviada ya no se puede editar';
  END IF;
  IF NOT ((OLD.estado = 'BORRADOR' AND NEW.estado IN ('BORRADOR','ENVIADA','ANULADA'))
          OR (OLD.estado = 'ENVIADA' AND NEW.estado IN ('PARCIAL','RECIBIDA','ANULADA'))
          OR (OLD.estado = 'PARCIAL' AND NEW.estado IN ('RECIBIDA','CERRADA'))) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Ese cambio de estado de la orden de compra no está permitido';
  END IF;
  IF OLD.estado = 'BORRADOR' AND NEW.estado = 'ENVIADA'
     AND NOT EXISTS (SELECT 1 FROM ordenes_compra_detalle d WHERE d.id_empresa = NEW.id_empresa AND d.id_orden = NEW.id_orden) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Una orden de compra sin productos no se puede enviar';
  END IF;
  IF NEW.estado = 'ANULADA'
     AND EXISTS (SELECT 1 FROM recepciones r WHERE r.id_empresa = NEW.id_empresa AND r.id_orden = NEW.id_orden) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Una orden de compra con recepciones no se puede anular; ciérrela';
  END IF;
  IF NEW.estado IN ('PARCIAL','CERRADA')
     AND NOT EXISTS (SELECT 1 FROM recepciones r WHERE r.id_empresa = NEW.id_empresa AND r.id_orden = NEW.id_orden) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'La orden de compra todavía no tiene recepciones';
  END IF;
  IF NEW.estado = 'RECIBIDA'
     AND EXISTS (SELECT 1 FROM ordenes_compra_detalle d
                  WHERE d.id_empresa = NEW.id_empresa AND d.id_orden = NEW.id_orden
                    AND d.cantidad > (SELECT COALESCE(SUM(rd.cantidad), 0) FROM recepciones_detalle rd
                                       WHERE rd.id_empresa = d.id_empresa AND rd.id_detalle_orden = d.id_detalle)) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'La orden de compra todavía tiene cantidades pendientes por recibir';
  END IF;
END//

CREATE TRIGGER oc_sin_delete BEFORE DELETE ON ordenes_compra FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Las órdenes de compra no se pueden borrar; anúlela'//

-- 3. Las líneas de una orden solo se cambian o se quitan mientras la orden está en BORRADOR,
--    y una línea no se pasa a otra orden.
CREATE TRIGGER ocd_valida_cambio BEFORE UPDATE ON ordenes_compra_detalle FOR EACH ROW
BEGIN
  IF NOT (NEW.id_detalle <=> OLD.id_detalle AND NEW.id_empresa <=> OLD.id_empresa AND NEW.id_orden <=> OLD.id_orden) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Una línea no se puede pasar a otra orden de compra';
  END IF;
  IF (SELECT estado FROM ordenes_compra WHERE id_empresa = OLD.id_empresa AND id_orden = OLD.id_orden) <> 'BORRADOR' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Las líneas de una orden de compra enviada no se pueden cambiar';
  END IF;
END//

CREATE TRIGGER ocd_valida_borrado BEFORE DELETE ON ordenes_compra_detalle FOR EACH ROW
BEGIN
  IF (SELECT estado FROM ordenes_compra WHERE id_empresa = OLD.id_empresa AND id_orden = OLD.id_orden) <> 'BORRADOR' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Las líneas de una orden de compra enviada no se pueden quitar';
  END IF;
END//

-- 4. Recepciones: de solo inserción (un error se corrige con un ajuste).
--    Si vienen de una orden, deben ser de su proveedor y su bodega, y la orden debe estar enviada.
CREATE TRIGGER rec_valida BEFORE INSERT ON recepciones FOR EACH ROW
BEGIN
  DECLARE v_proveedor INT UNSIGNED;
  DECLARE v_bodega INT UNSIGNED;
  DECLARE v_estado VARCHAR(20);
  IF NEW.id_orden IS NOT NULL THEN
    SELECT id_proveedor, id_bodega, estado INTO v_proveedor, v_bodega, v_estado
      FROM ordenes_compra WHERE id_empresa = NEW.id_empresa AND id_orden = NEW.id_orden;
    IF v_estado IN ('BORRADOR','ANULADA') THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Solo se recibe mercancía de órdenes de compra enviadas';
    END IF;
    IF v_proveedor <> NEW.id_proveedor OR v_bodega <> NEW.id_bodega THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'El proveedor y la bodega de la recepción deben ser los de la orden de compra';
    END IF;
  END IF;
END//

CREATE TRIGGER rec_sin_update BEFORE UPDATE ON recepciones FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Las recepciones no se pueden modificar; registre un ajuste'//
CREATE TRIGGER rec_sin_delete BEFORE DELETE ON recepciones FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Las recepciones no se pueden borrar; registre un ajuste'//

-- Cada producto recibido de una orden corresponde a una de sus líneas, del mismo producto,
-- y en total nunca se recibe más de lo pedido. Una compra directa no tiene líneas de orden.
CREATE TRIGGER recd_valida BEFORE INSERT ON recepciones_detalle FOR EACH ROW
BEGIN
  DECLARE v_orden BIGINT UNSIGNED;
  DECLARE v_orden_linea BIGINT UNSIGNED;
  DECLARE v_producto INT UNSIGNED;
  DECLARE v_pedida DECIMAL(14,2);
  DECLARE v_recibida DECIMAL(16,2);
  SELECT id_orden INTO v_orden FROM recepciones WHERE id_empresa = NEW.id_empresa AND id_recepcion = NEW.id_recepcion;
  IF v_orden IS NULL THEN
    IF NEW.id_detalle_orden IS NOT NULL THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Una compra directa no tiene líneas de orden de compra';
    END IF;
  ELSE
    IF NEW.id_detalle_orden IS NULL THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Cada producto recibido debe corresponder a una línea de la orden de compra';
    END IF;
    SELECT id_orden, id_producto, cantidad INTO v_orden_linea, v_producto, v_pedida
      FROM ordenes_compra_detalle WHERE id_empresa = NEW.id_empresa AND id_detalle = NEW.id_detalle_orden;
    IF NOT (v_orden_linea <=> v_orden) OR NOT (v_producto <=> NEW.id_producto) THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'La línea recibida no es de esa orden de compra o es de otro producto';
    END IF;
    SELECT COALESCE(SUM(cantidad), 0) INTO v_recibida
      FROM recepciones_detalle WHERE id_empresa = NEW.id_empresa AND id_detalle_orden = NEW.id_detalle_orden;
    IF v_recibida + NEW.cantidad > v_pedida THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'No se puede recibir más de lo pedido en la orden de compra';
    END IF;
  END IF;
END//

CREATE TRIGGER recd_sin_update BEFORE UPDATE ON recepciones_detalle FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Las recepciones no se pueden modificar; registre un ajuste'//
CREATE TRIGGER recd_sin_delete BEFORE DELETE ON recepciones_detalle FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Las recepciones no se pueden borrar; registre un ajuste'//

-- 5. El ingreso de una recepción entra a la bodega de la recepción, con la cantidad y el costo
--    de uno de sus productos, y una sola vez por producto. Si la recepción no existe, la llave
--    foránea fk_mov_recepcion lo rechaza.
CREATE TRIGGER mov_valida_recepcion BEFORE INSERT ON movimientos FOR EACH ROW FOLLOWS mov_valida_traslado
BEGIN
  DECLARE v_bodega INT UNSIGNED;
  DECLARE v_cantidad DECIMAL(14,2);
  DECLARE v_costo DECIMAL(14,2);
  IF NEW.id_recepcion IS NOT NULL AND NEW.tipo = 'INGRESO' THEN
    SELECT id_bodega INTO v_bodega FROM recepciones WHERE id_empresa = NEW.id_empresa AND id_recepcion = NEW.id_recepcion;
    IF v_bodega IS NOT NULL THEN
      IF v_bodega <> NEW.id_bodega THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'La bodega del ingreso no coincide con la de la recepción';
      END IF;
      SELECT cantidad, costo_unitario INTO v_cantidad, v_costo
        FROM recepciones_detalle WHERE id_empresa = NEW.id_empresa AND id_recepcion = NEW.id_recepcion AND id_producto = NEW.id_producto;
      IF v_cantidad IS NULL OR v_cantidad <> NEW.cantidad OR NOT (v_costo <=> NEW.costo_unitario) THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'El ingreso debe tener el producto, la cantidad y el costo de la recepción';
      END IF;
      IF EXISTS (SELECT 1 FROM movimientos m WHERE m.id_empresa = NEW.id_empresa AND m.id_recepcion = NEW.id_recepcion
                                                AND m.id_producto = NEW.id_producto) THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Ese producto de la recepción ya tiene su ingreso';
      END IF;
    END IF;
  END IF;
END//
DELIMITER ;

-- 6. Lo que falta por llegar de cada línea de las órdenes ENVIADA y PARCIAL.
CREATE SQL SECURITY INVOKER VIEW v_compras_pendientes AS
SELECT o.id_empresa,
       o.id_orden,
       o.numero,
       o.id_bodega,
       o.fecha_esperada,
       d.id_detalle,
       d.id_producto,
       d.cantidad AS pedida,
       COALESCE(SUM(rd.cantidad), 0) AS recibida,
       d.cantidad - COALESCE(SUM(rd.cantidad), 0) AS pendiente
FROM ordenes_compra o
JOIN ordenes_compra_detalle d ON d.id_empresa = o.id_empresa AND d.id_orden = o.id_orden
LEFT JOIN recepciones_detalle rd ON rd.id_empresa = d.id_empresa AND rd.id_detalle_orden = d.id_detalle
WHERE o.estado IN ('ENVIADA','PARCIAL')
GROUP BY o.id_empresa, o.id_orden, o.numero, o.id_bodega, o.fecha_esperada, d.id_detalle, d.id_producto, d.cantidad
HAVING pendiente > 0;
