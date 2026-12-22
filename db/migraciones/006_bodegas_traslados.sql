-- =====================================================================
-- QASO SYSTEM · Migración 006 · Varias bodegas y traslados
--
-- Las tablas bodegas y traslados existen. Esta migración
-- agrega lo que faltaba para usarlas:
--   1. bodegas asignadas a cada usuario BODEGA (usuarios_bodegas);
--   2. datos de la anulación de un traslado;
--   3. un traslado recibido o anulado ya no cambia, y nunca se borra;
--   4. al anular, la mercancía puede volver a la bodega de origen;
--   5. la vista v_stock_transito (mercancía que salió y aún no llega).
--
-- Flujo de un traslado (dos pasos):
--   enviar  -> TRASLADO_SALIDA en el origen, estado EN_TRANSITO
--   recibir -> TRASLADO_ENTRADA en el destino, estado RECIBIDO
--   anular  -> estado ANULADO y TRASLADO_ENTRADA de vuelta en el origen
-- =====================================================================

-- 1. Bodegas en las que puede trabajar cada usuario BODEGA.
--    ADMIN y CONSULTA trabajan con todas, así que no necesitan filas aquí.
CREATE TABLE usuarios_bodegas (
  id_empresa   INT UNSIGNED NOT NULL,
  id_usuario   INT UNSIGNED NOT NULL,
  id_bodega    INT UNSIGNED NOT NULL,
  asignado_en  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id_usuario, id_bodega),
  CONSTRAINT fk_ub_usuario FOREIGN KEY (id_empresa, id_usuario) REFERENCES usuarios (id_empresa, id_usuario),
  CONSTRAINT fk_ub_bodega  FOREIGN KEY (id_empresa, id_bodega)  REFERENCES bodegas (id_empresa, id_bodega),
  INDEX ix_ub_bodega (id_empresa, id_bodega)
);

-- Los usuarios BODEGA que ya existen siguen trabajando en la bodega PRINCIPAL de su empresa
INSERT INTO usuarios_bodegas (id_empresa, id_usuario, id_bodega)
SELECT u.id_empresa, u.id_usuario, b.id_bodega
FROM usuarios u
JOIN roles r   ON r.id_rol = u.id_rol AND r.nombre = 'BODEGA'
JOIN bodegas b ON b.id_empresa = u.id_empresa AND b.codigo = 'PRINCIPAL';

-- 2. Quién anuló el traslado, cuándo y por qué
ALTER TABLE traslados
  ADD COLUMN id_usuario_anula  INT UNSIGNED NULL,
  ADD COLUMN anulado_en        DATETIME     NULL,
  ADD COLUMN motivo_anulacion  VARCHAR(250) NULL,
  ADD CONSTRAINT fk_tra_anula   FOREIGN KEY (id_empresa, id_usuario_anula) REFERENCES usuarios (id_empresa, id_usuario),
  ADD CONSTRAINT ck_tra_anulado CHECK ((estado = 'ANULADO') = (anulado_en IS NOT NULL)),
  ADD CONSTRAINT ck_tra_motivo  CHECK (estado <> 'ANULADO'
                                      OR (motivo_anulacion IS NOT NULL AND CHAR_LENGTH(TRIM(motivo_anulacion)) >= 5)),
  ADD INDEX ix_tra_estado (id_empresa, estado);

DELIMITER //
-- 3. Un traslado solo cambia mientras está EN_TRANSITO, y solo en su estado y en los datos
--    de la recepción o de la anulación. Origen, destino, fecha y quién lo envió no cambian.
CREATE TRIGGER tra_valida_cambio BEFORE UPDATE ON traslados FOR EACH ROW
BEGIN
  IF OLD.estado <> 'EN_TRANSITO' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Un traslado recibido o anulado no se puede modificar';
  END IF;
  IF NOT (NEW.id_traslado <=> OLD.id_traslado AND NEW.id_empresa <=> OLD.id_empresa
          AND NEW.id_bodega_origen <=> OLD.id_bodega_origen AND NEW.id_bodega_destino <=> OLD.id_bodega_destino
          AND NEW.fecha <=> OLD.fecha AND NEW.observaciones <=> OLD.observaciones
          AND NEW.id_usuario <=> OLD.id_usuario AND NEW.registrado_en <=> OLD.registrado_en) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Los datos del envío de un traslado no se pueden cambiar';
  END IF;
END//

CREATE TRIGGER tra_sin_delete BEFORE DELETE ON traslados FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Los traslados no se pueden borrar; anúlelo'//

-- 4. Reemplaza el disparador de la migración 003:
--    la salida siempre es del origen; la entrada es al destino, o al origen si el traslado
--    se anuló (la mercancía vuelve). El orden de los pasos lo controla el backend con
--    bloqueo de fila; aquí no se revisa el estado para que la restauración de un respaldo
--    pueda cargar traslados ya recibidos con sus movimientos.
DROP TRIGGER mov_valida_traslado//
CREATE TRIGGER mov_valida_traslado BEFORE INSERT ON movimientos FOR EACH ROW
BEGIN
  DECLARE v_origen INT UNSIGNED;
  DECLARE v_destino INT UNSIGNED;
  DECLARE v_estado VARCHAR(20);
  IF NEW.id_traslado IS NOT NULL THEN
    SELECT id_bodega_origen, id_bodega_destino, estado INTO v_origen, v_destino, v_estado
      FROM traslados WHERE id_traslado = NEW.id_traslado AND id_empresa = NEW.id_empresa;
    IF (NEW.tipo = 'TRASLADO_SALIDA' AND NEW.id_bodega <> v_origen)
       OR (NEW.tipo = 'TRASLADO_ENTRADA' AND NEW.id_bodega <> v_destino
           AND NOT (NEW.id_bodega = v_origen AND v_estado = 'ANULADO')) THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'La bodega del movimiento no coincide con la del traslado';
    END IF;
  END IF;
END//
DELIMITER ;

-- 5. Mercancía en camino: lo que salió en traslados que siguen EN_TRANSITO.
--    No aparece en v_stock ni en v_stock_producto porque ya salió del origen y aún no entra al destino.
CREATE SQL SECURITY INVOKER VIEW v_stock_transito AS
SELECT t.id_empresa,
       m.id_producto,
       t.id_bodega_origen,
       t.id_bodega_destino,
       SUM(m.cantidad) AS cantidad
FROM traslados t
JOIN movimientos m ON m.id_empresa = t.id_empresa AND m.id_traslado = t.id_traslado AND m.tipo = 'TRASLADO_SALIDA'
WHERE t.estado = 'EN_TRANSITO'
GROUP BY t.id_empresa, m.id_producto, t.id_bodega_origen, t.id_bodega_destino;
