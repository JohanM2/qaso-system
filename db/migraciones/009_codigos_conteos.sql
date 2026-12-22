-- =====================================================================
-- QASO SYSTEM · Migración 009 · Códigos de barras y conteo físico
--
-- La columna productos.codigo_barras existe (migración 002),
-- única por empresa. Esta migración agrega:
--   1. el formato del código de barras: caracteres imprimibles (ASCII), sin
--      espacios al principio ni al final, hasta 64. El dígito de verificación
--      de EAN-8, EAN-13 y UPC-A lo revisa el backend;
--   2. dos contadores nuevos por empresa: los códigos internos EAN-13
--      (prefijo 2009: los prefijos GS1 200 a 299 son de uso interno, igual que
--      los de los datos de prueba) y los conteos físicos (CF-000012);
--   3. el conteo físico de una bodega: se abre, se escanea lo que hay y un
--      ADMIN lo aplica. Las diferencias se registran como ajustes con motivo
--      "Conteo físico" que apuntan al conteo (movimientos.id_conteo).
--
-- Flujo de un conteo:  ABIERTO -> APLICADO
--                         \
--                          ANULADO (con motivo; no mueve el inventario)
-- Solo puede haber un conteo ABIERTO por bodega.
--
-- Igual que en las migraciones 006 y 007, los disparadores de inserción no
-- revisan el estado del conteo, para que la restauración de un respaldo pueda
-- cargar conteos ya aplicados con sus líneas y sus ajustes; el orden de los
-- pasos lo controla el backend con bloqueo de fila.
-- =====================================================================

-- 1. Formato del código de barras
ALTER TABLE productos
  ADD CONSTRAINT ck_prd_barras CHECK (codigo_barras IS NULL OR REGEXP_LIKE(codigo_barras, '^[!-~]([ -~]{0,62}[!-~])?$', 'c'));

-- 2. Contadores nuevos
ALTER TABLE consecutivos
  MODIFY COLUMN documento ENUM('ORDEN_COMPRA','TRASLADO','RECEPCION','CONTEO','CODIGO_INTERNO') NOT NULL;

-- 3. Conteo físico de una bodega.
--    bodega_abierta repite id_bodega mientras el conteo está ABIERTO y queda vacía después:
--    con su índice único, la base de datos impide dos conteos abiertos en la misma bodega.
CREATE TABLE conteos (
  id_conteo          BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  id_empresa         INT UNSIGNED NOT NULL,
  numero             INT UNSIGNED NOT NULL DEFAULT 0,
  id_bodega          INT UNSIGNED NOT NULL,
  estado             ENUM('ABIERTO','APLICADO','ANULADO') NOT NULL DEFAULT 'ABIERTO',
  bodega_abierta     INT UNSIGNED NULL,
  observaciones      VARCHAR(250) NULL,
  id_usuario         INT UNSIGNED NOT NULL,
  abierto_en         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  id_usuario_aplica  INT UNSIGNED NULL,
  aplicado_en        DATETIME     NULL,
  id_usuario_anula   INT UNSIGNED NULL,
  anulado_en         DATETIME     NULL,
  motivo_anulacion   VARCHAR(250) NULL,
  CONSTRAINT uq_cnt_empresa  UNIQUE (id_empresa, id_conteo),
  CONSTRAINT uq_cnt_numero   UNIQUE (id_empresa, numero),
  CONSTRAINT uq_cnt_abierto  UNIQUE (id_empresa, bodega_abierta),
  CONSTRAINT fk_cnt_empresa  FOREIGN KEY (id_empresa) REFERENCES empresas (id_empresa),
  CONSTRAINT fk_cnt_bodega   FOREIGN KEY (id_empresa, id_bodega)         REFERENCES bodegas (id_empresa, id_bodega),
  CONSTRAINT fk_cnt_usuario  FOREIGN KEY (id_empresa, id_usuario)        REFERENCES usuarios (id_empresa, id_usuario),
  CONSTRAINT fk_cnt_aplica   FOREIGN KEY (id_empresa, id_usuario_aplica) REFERENCES usuarios (id_empresa, id_usuario),
  CONSTRAINT fk_cnt_anula    FOREIGN KEY (id_empresa, id_usuario_anula)  REFERENCES usuarios (id_empresa, id_usuario),
  CONSTRAINT ck_cnt_numero   CHECK (numero > 0),
  CONSTRAINT ck_cnt_abierta  CHECK (bodega_abierta <=> IF(estado = 'ABIERTO', id_bodega, NULL)),
  CONSTRAINT ck_cnt_aplicado CHECK ((estado = 'APLICADO') = (aplicado_en IS NOT NULL AND id_usuario_aplica IS NOT NULL)),
  CONSTRAINT ck_cnt_anulado  CHECK ((estado = 'ANULADO') = (anulado_en IS NOT NULL AND id_usuario_anula IS NOT NULL
                                    AND motivo_anulacion IS NOT NULL AND CHAR_LENGTH(TRIM(motivo_anulacion)) >= 5)),
  INDEX ix_con_estado (id_empresa, estado)
);

-- Lo contado de cada producto. «lecturas» cuenta las veces que se escaneó (evidencia del conteo);
-- «stock_sistema» es el saldo de la bodega en el momento de aplicar el conteo.
CREATE TABLE conteos_detalle (
  id_empresa      INT UNSIGNED    NOT NULL,
  id_conteo       BIGINT UNSIGNED NOT NULL,
  id_producto     INT UNSIGNED    NOT NULL,
  cantidad        DECIMAL(14,2)   NOT NULL,
  lecturas        INT UNSIGNED    NOT NULL DEFAULT 0,
  stock_sistema   DECIMAL(16,2)   NULL,
  id_usuario      INT UNSIGNED    NOT NULL,
  actualizado_en  DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id_conteo, id_producto),
  CONSTRAINT fk_cntd_conteo   FOREIGN KEY (id_empresa, id_conteo)   REFERENCES conteos (id_empresa, id_conteo),
  CONSTRAINT fk_cntd_producto FOREIGN KEY (id_empresa, id_producto) REFERENCES productos (id_empresa, id_producto),
  CONSTRAINT fk_cntd_usuario  FOREIGN KEY (id_empresa, id_usuario)  REFERENCES usuarios (id_empresa, id_usuario),
  CONSTRAINT ck_cntd_cantidad CHECK (cantidad >= 0 AND cantidad <= 1000000000),
  CONSTRAINT ck_cntd_stock    CHECK (stock_sistema IS NULL OR stock_sistema >= 0)
);

-- Los ajustes de un conteo apuntan a él
ALTER TABLE movimientos
  ADD COLUMN id_conteo BIGINT UNSIGNED NULL AFTER id_recepcion,
  ADD CONSTRAINT fk_mov_conteo FOREIGN KEY (id_empresa, id_conteo) REFERENCES conteos (id_empresa, id_conteo),
  ADD CONSTRAINT ck_mov_conteo CHECK (id_conteo IS NULL OR tipo IN ('AJUSTE_POSITIVO','AJUSTE_NEGATIVO'));

DELIMITER //
CREATE TRIGGER cnt_numero BEFORE INSERT ON conteos FOR EACH ROW
BEGIN
  DECLARE v INT UNSIGNED DEFAULT NEW.numero;
  CALL siguiente_numero(NEW.id_empresa, 'CONTEO', v);
  SET NEW.numero = v;
END//

-- Un conteo aplicado o anulado no cambia; solo pasa de ABIERTO a APLICADO (con productos) o a ANULADO
CREATE TRIGGER cnt_valida_cambio BEFORE UPDATE ON conteos FOR EACH ROW
BEGIN
  IF OLD.estado <> 'ABIERTO' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Un conteo aplicado o anulado no se puede modificar';
  END IF;
  IF NOT (NEW.id_conteo <=> OLD.id_conteo AND NEW.id_empresa <=> OLD.id_empresa AND NEW.numero <=> OLD.numero
          AND NEW.id_bodega <=> OLD.id_bodega AND NEW.id_usuario <=> OLD.id_usuario AND NEW.abierto_en <=> OLD.abierto_en) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'El número, la bodega y el autor de un conteo no se pueden cambiar';
  END IF;
  IF NEW.estado = 'APLICADO'
     AND NOT EXISTS (SELECT 1 FROM conteos_detalle d WHERE d.id_empresa = NEW.id_empresa AND d.id_conteo = NEW.id_conteo) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Un conteo sin productos no se puede aplicar';
  END IF;
END//

CREATE TRIGGER cnt_sin_delete BEFORE DELETE ON conteos FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Los conteos no se pueden borrar; anúlelo'//

-- Las líneas solo cambian, o se quitan, mientras el conteo está ABIERTO
CREATE TRIGGER cntd_valida_cambio BEFORE UPDATE ON conteos_detalle FOR EACH ROW
BEGIN
  IF NOT (NEW.id_empresa <=> OLD.id_empresa AND NEW.id_conteo <=> OLD.id_conteo AND NEW.id_producto <=> OLD.id_producto) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Una línea no se puede pasar a otro conteo ni a otro producto';
  END IF;
  IF (SELECT estado FROM conteos WHERE id_empresa = OLD.id_empresa AND id_conteo = OLD.id_conteo) <> 'ABIERTO' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Las líneas de un conteo aplicado o anulado no se pueden cambiar';
  END IF;
END//

CREATE TRIGGER cntd_valida_borrado BEFORE DELETE ON conteos_detalle FOR EACH ROW
BEGIN
  IF (SELECT estado FROM conteos WHERE id_empresa = OLD.id_empresa AND id_conteo = OLD.id_conteo) <> 'ABIERTO' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Las líneas de un conteo aplicado o anulado no se pueden quitar';
  END IF;
END//

-- El ajuste de un conteo va a su bodega, por un producto contado, y lleva el motivo "Conteo físico"
CREATE TRIGGER mov_valida_conteo BEFORE INSERT ON movimientos FOR EACH ROW FOLLOWS mov_valida_recepcion
BEGIN
  DECLARE v_bodega INT UNSIGNED;
  IF NEW.id_conteo IS NOT NULL THEN
    SELECT id_bodega INTO v_bodega FROM conteos WHERE id_empresa = NEW.id_empresa AND id_conteo = NEW.id_conteo;
    IF NOT (v_bodega <=> NEW.id_bodega) THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'La bodega del ajuste no coincide con la del conteo';
    END IF;
    IF NOT (NEW.motivo <=> 'Conteo físico') THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'El ajuste de un conteo lleva el motivo Conteo físico';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM conteos_detalle d WHERE d.id_empresa = NEW.id_empresa AND d.id_conteo = NEW.id_conteo
                                                    AND d.id_producto = NEW.id_producto) THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Ese producto no está en el conteo';
    END IF;
    IF EXISTS (SELECT 1 FROM movimientos m WHERE m.id_empresa = NEW.id_empresa AND m.id_conteo = NEW.id_conteo
                                             AND m.id_producto = NEW.id_producto) THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Ese producto del conteo ya tiene su ajuste';
    END IF;
  END IF;
END//
DELIMITER ;
