-- Traslado de mercancía de una bodega a otra.
-- EN_TRANSITO: salió del origen y aún no llega; RECIBIDO: ya entró al destino.
CREATE TABLE traslados (
  id_traslado        BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  id_empresa         INT UNSIGNED NOT NULL,
  id_bodega_origen   INT UNSIGNED NOT NULL,
  id_bodega_destino  INT UNSIGNED NOT NULL,
  fecha              DATE         NOT NULL,
  estado             ENUM('EN_TRANSITO','RECIBIDO','ANULADO') NOT NULL DEFAULT 'EN_TRANSITO',
  observaciones      VARCHAR(250) NULL,
  id_usuario         INT UNSIGNED NOT NULL,
  registrado_en      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  id_usuario_recibe  INT UNSIGNED NULL,
  recibido_en        DATETIME     NULL,
  CONSTRAINT uq_tra_empresa  UNIQUE (id_empresa, id_traslado),
  CONSTRAINT fk_tra_empresa  FOREIGN KEY (id_empresa) REFERENCES empresas (id_empresa),
  CONSTRAINT fk_tra_origen   FOREIGN KEY (id_empresa, id_bodega_origen)  REFERENCES bodegas (id_empresa, id_bodega),
  CONSTRAINT fk_tra_destino  FOREIGN KEY (id_empresa, id_bodega_destino) REFERENCES bodegas (id_empresa, id_bodega),
  CONSTRAINT fk_tra_usuario  FOREIGN KEY (id_empresa, id_usuario)        REFERENCES usuarios (id_empresa, id_usuario),
  CONSTRAINT fk_tra_recibe   FOREIGN KEY (id_empresa, id_usuario_recibe) REFERENCES usuarios (id_empresa, id_usuario),
  CONSTRAINT ck_tra_bodegas  CHECK (id_bodega_origen <> id_bodega_destino),
  CONSTRAINT ck_tra_fecha    CHECK (fecha BETWEEN '2000-01-01' AND '2100-12-31'),
  CONSTRAINT ck_tra_recibido CHECK ((estado = 'RECIBIDO') = (recibido_en IS NOT NULL)),
  INDEX ix_tra_fecha (id_empresa, fecha)
);

-- Cada entrada o salida de mercancía de una bodega.
CREATE TABLE movimientos (
  id_movimiento     BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  id_empresa        INT UNSIGNED  NOT NULL,
  id_bodega         INT UNSIGNED  NOT NULL,
  id_producto       INT UNSIGNED  NOT NULL,
  fecha             DATE          NOT NULL,
  tipo              ENUM('INGRESO','SALIDA','AJUSTE_POSITIVO','AJUSTE_NEGATIVO',
                         'TRASLADO_ENTRADA','TRASLADO_SALIDA') NOT NULL,
  cantidad          DECIMAL(14,2) NOT NULL,
  -- Costo por unidad, cuando se conoce (por ejemplo, al recibir una compra)
  costo_unitario    DECIMAL(14,2) NULL,
  motivo            VARCHAR(40)   NULL,
  observaciones     VARCHAR(250)  NULL,
  -- Saldo de ese producto en esa bodega justo después del movimiento (evidencia)
  stock_resultante  DECIMAL(16,2) NOT NULL,
  id_traslado       BIGINT UNSIGNED NULL,
  -- Recepción de compra que originó el ingreso (la llave foránea se agrega en la migración 004)
  id_recepcion      BIGINT UNSIGNED NULL,
  id_usuario        INT UNSIGNED  NOT NULL,
  registrado_en     DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_mov_empresa   FOREIGN KEY (id_empresa) REFERENCES empresas (id_empresa),
  CONSTRAINT fk_mov_bodega    FOREIGN KEY (id_empresa, id_bodega)   REFERENCES bodegas (id_empresa, id_bodega),
  CONSTRAINT fk_mov_producto  FOREIGN KEY (id_empresa, id_producto) REFERENCES productos (id_empresa, id_producto),
  CONSTRAINT fk_mov_usuario   FOREIGN KEY (id_empresa, id_usuario)  REFERENCES usuarios (id_empresa, id_usuario),
  CONSTRAINT fk_mov_traslado  FOREIGN KEY (id_empresa, id_traslado) REFERENCES traslados (id_empresa, id_traslado),
  CONSTRAINT ck_mov_cantidad  CHECK (cantidad > 0 AND cantidad <= 1000000000),
  CONSTRAINT ck_mov_costo     CHECK (costo_unitario IS NULL OR costo_unitario >= 0),
  CONSTRAINT ck_mov_resultado CHECK (stock_resultante >= 0),
  CONSTRAINT ck_mov_fecha     CHECK (fecha BETWEEN '2000-01-01' AND '2100-12-31'),
  -- Los ajustes siempre llevan motivo
  CONSTRAINT ck_mov_motivo    CHECK (tipo NOT IN ('AJUSTE_POSITIVO','AJUSTE_NEGATIVO')
                                     OR (motivo IS NOT NULL AND CHAR_LENGTH(TRIM(motivo)) > 0)),
  -- Un movimiento de traslado siempre pertenece a un traslado, y solo esos
  CONSTRAINT ck_mov_traslado  CHECK ((tipo IN ('TRASLADO_ENTRADA','TRASLADO_SALIDA')) = (id_traslado IS NOT NULL)),
  -- Solo un ingreso puede venir de una recepción de compra
  CONSTRAINT ck_mov_recepcion CHECK (id_recepcion IS NULL OR tipo = 'INGRESO'),
  INDEX ix_mov_producto (id_empresa, id_producto, id_bodega, fecha),
  INDEX ix_mov_fecha (id_empresa, fecha),
  INDEX ix_mov_recepcion (id_empresa, id_recepcion)
);

DELIMITER //
-- Los movimientos son de solo inserción
CREATE TRIGGER mov_sin_update BEFORE UPDATE ON movimientos FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Los movimientos no se pueden modificar; registre un ajuste'//
CREATE TRIGGER mov_sin_delete BEFORE DELETE ON movimientos FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Los movimientos no se pueden borrar; registre un ajuste'//

-- Un movimiento de traslado debe salir de la bodega de origen o entrar a la de destino
CREATE TRIGGER mov_valida_traslado BEFORE INSERT ON movimientos FOR EACH ROW
BEGIN
  DECLARE v_origen INT UNSIGNED;
  DECLARE v_destino INT UNSIGNED;
  IF NEW.id_traslado IS NOT NULL THEN
    SELECT id_bodega_origen, id_bodega_destino INTO v_origen, v_destino
      FROM traslados WHERE id_traslado = NEW.id_traslado AND id_empresa = NEW.id_empresa;
    IF (NEW.tipo = 'TRASLADO_SALIDA' AND NEW.id_bodega <> v_origen)
       OR (NEW.tipo = 'TRASLADO_ENTRADA' AND NEW.id_bodega <> v_destino) THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'La bodega del movimiento no coincide con la del traslado';
    END IF;
  END IF;
END//
DELIMITER ;

-- Stock de cada producto en cada bodega donde ha tenido movimientos.
CREATE SQL SECURITY INVOKER VIEW v_stock AS
SELECT m.id_empresa,
       m.id_producto,
       m.id_bodega,
       SUM(CASE WHEN m.tipo IN ('INGRESO','AJUSTE_POSITIVO','TRASLADO_ENTRADA')
                THEN m.cantidad ELSE -m.cantidad END) AS stock
FROM movimientos m
GROUP BY m.id_empresa, m.id_producto, m.id_bodega;

-- Stock total de cada producto (todas las bodegas). Incluye los productos sin movimientos (stock 0).
CREATE SQL SECURITY INVOKER VIEW v_stock_producto AS
SELECT p.id_empresa,
       p.id_producto,
       p.codigo,
       p.nombre,
       p.stock_minimo,
       p.activo,
       COALESCE(SUM(CASE WHEN m.tipo IN ('INGRESO','AJUSTE_POSITIVO','TRASLADO_ENTRADA')
                         THEN m.cantidad ELSE -m.cantidad END), 0) AS stock
FROM productos p
LEFT JOIN movimientos m ON m.id_empresa = p.id_empresa AND m.id_producto = p.id_producto
GROUP BY p.id_empresa, p.id_producto;
