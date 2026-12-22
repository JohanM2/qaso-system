-- =====================================================================
-- QASO SYSTEM · Migración 004 · Compras
-- Proveedores, órdenes de compra y recepción de mercancía.
--
-- Flujo: se crea una orden de compra a un proveedor; cuando llega la
-- mercancía se registra una recepción (puede ser parcial). Cada línea
-- recibida genera un movimiento INGRESO enlazado a la recepción.
-- =====================================================================

CREATE TABLE proveedores (
  id_proveedor  INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  id_empresa    INT UNSIGNED NOT NULL,
  nit           VARCHAR(20)  NULL,
  nombre        VARCHAR(100) NOT NULL,
  contacto      VARCHAR(100) NULL,
  telefono      VARCHAR(30)  NULL,
  correo        VARCHAR(254) NULL,
  direccion     VARCHAR(200) NULL,
  activo        BOOLEAN      NOT NULL DEFAULT TRUE,
  creado_en     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_prv_nit     UNIQUE (id_empresa, nit),
  CONSTRAINT uq_prv_empresa UNIQUE (id_empresa, id_proveedor),
  CONSTRAINT fk_prv_empresa FOREIGN KEY (id_empresa) REFERENCES empresas (id_empresa),
  CONSTRAINT ck_prv_nombre  CHECK (CHAR_LENGTH(TRIM(nombre)) >= 2),
  INDEX ix_prv_nombre (id_empresa, nombre)
);

-- numero: consecutivo visible de la orden dentro de cada empresa (OC-1, OC-2, ...)
CREATE TABLE ordenes_compra (
  id_orden        BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  id_empresa      INT UNSIGNED NOT NULL,
  numero          INT UNSIGNED NOT NULL,
  id_proveedor    INT UNSIGNED NOT NULL,
  -- Bodega donde se espera recibir la mercancía
  id_bodega       INT UNSIGNED NOT NULL,
  fecha           DATE         NOT NULL,
  fecha_esperada  DATE         NULL,
  estado          ENUM('BORRADOR','ENVIADA','PARCIAL','RECIBIDA','ANULADA') NOT NULL DEFAULT 'BORRADOR',
  observaciones   VARCHAR(250) NULL,
  id_usuario      INT UNSIGNED NOT NULL,
  creado_en       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_oc_numero    UNIQUE (id_empresa, numero),
  CONSTRAINT uq_oc_empresa   UNIQUE (id_empresa, id_orden),
  CONSTRAINT fk_oc_empresa   FOREIGN KEY (id_empresa) REFERENCES empresas (id_empresa),
  CONSTRAINT fk_oc_proveedor FOREIGN KEY (id_empresa, id_proveedor) REFERENCES proveedores (id_empresa, id_proveedor),
  CONSTRAINT fk_oc_bodega    FOREIGN KEY (id_empresa, id_bodega)    REFERENCES bodegas (id_empresa, id_bodega),
  CONSTRAINT fk_oc_usuario   FOREIGN KEY (id_empresa, id_usuario)   REFERENCES usuarios (id_empresa, id_usuario),
  CONSTRAINT ck_oc_numero    CHECK (numero > 0),
  CONSTRAINT ck_oc_fecha     CHECK (fecha BETWEEN '2000-01-01' AND '2100-12-31'),
  CONSTRAINT ck_oc_esperada  CHECK (fecha_esperada IS NULL OR fecha_esperada >= fecha),
  INDEX ix_oc_estado (id_empresa, estado, fecha)
);

CREATE TABLE ordenes_compra_detalle (
  id_detalle      BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  id_empresa      INT UNSIGNED  NOT NULL,
  id_orden        BIGINT UNSIGNED NOT NULL,
  id_producto     INT UNSIGNED  NOT NULL,
  cantidad        DECIMAL(14,2) NOT NULL,
  costo_unitario  DECIMAL(14,2) NOT NULL,
  CONSTRAINT uq_ocd_producto UNIQUE (id_orden, id_producto),
  CONSTRAINT uq_ocd_empresa  UNIQUE (id_empresa, id_detalle),
  CONSTRAINT fk_ocd_orden    FOREIGN KEY (id_empresa, id_orden)    REFERENCES ordenes_compra (id_empresa, id_orden),
  CONSTRAINT fk_ocd_producto FOREIGN KEY (id_empresa, id_producto) REFERENCES productos (id_empresa, id_producto),
  CONSTRAINT ck_ocd_cantidad CHECK (cantidad > 0 AND cantidad <= 1000000000),
  CONSTRAINT ck_ocd_costo    CHECK (costo_unitario >= 0)
);

-- Llegada de mercancía. Puede venir de una orden de compra o ser una compra directa (id_orden NULL).
CREATE TABLE recepciones (
  id_recepcion         BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  id_empresa           INT UNSIGNED NOT NULL,
  id_orden             BIGINT UNSIGNED NULL,
  id_proveedor         INT UNSIGNED NOT NULL,
  id_bodega            INT UNSIGNED NOT NULL,
  fecha                DATE         NOT NULL,
  -- Factura o remisión del proveedor
  documento_proveedor  VARCHAR(40)  NULL,
  observaciones        VARCHAR(250) NULL,
  id_usuario           INT UNSIGNED NOT NULL,
  registrado_en        DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_rec_empresa   UNIQUE (id_empresa, id_recepcion),
  CONSTRAINT fk_rec_empresa   FOREIGN KEY (id_empresa) REFERENCES empresas (id_empresa),
  CONSTRAINT fk_rec_orden     FOREIGN KEY (id_empresa, id_orden)     REFERENCES ordenes_compra (id_empresa, id_orden),
  CONSTRAINT fk_rec_proveedor FOREIGN KEY (id_empresa, id_proveedor) REFERENCES proveedores (id_empresa, id_proveedor),
  CONSTRAINT fk_rec_bodega    FOREIGN KEY (id_empresa, id_bodega)    REFERENCES bodegas (id_empresa, id_bodega),
  CONSTRAINT fk_rec_usuario   FOREIGN KEY (id_empresa, id_usuario)   REFERENCES usuarios (id_empresa, id_usuario),
  CONSTRAINT ck_rec_fecha     CHECK (fecha BETWEEN '2000-01-01' AND '2100-12-31'),
  INDEX ix_rec_fecha (id_empresa, fecha)
);

CREATE TABLE recepciones_detalle (
  id_detalle_recepcion  BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  id_empresa            INT UNSIGNED  NOT NULL,
  id_recepcion          BIGINT UNSIGNED NOT NULL,
  id_producto           INT UNSIGNED  NOT NULL,
  -- Línea de la orden que se está recibiendo (NULL en compras directas)
  id_detalle_orden      BIGINT UNSIGNED NULL,
  cantidad              DECIMAL(14,2) NOT NULL,
  costo_unitario        DECIMAL(14,2) NOT NULL,
  CONSTRAINT uq_recd_producto  UNIQUE (id_recepcion, id_producto),
  CONSTRAINT fk_recd_recepcion FOREIGN KEY (id_empresa, id_recepcion)     REFERENCES recepciones (id_empresa, id_recepcion),
  CONSTRAINT fk_recd_producto  FOREIGN KEY (id_empresa, id_producto)      REFERENCES productos (id_empresa, id_producto),
  CONSTRAINT fk_recd_detalle   FOREIGN KEY (id_empresa, id_detalle_orden) REFERENCES ordenes_compra_detalle (id_empresa, id_detalle),
  CONSTRAINT ck_recd_cantidad  CHECK (cantidad > 0 AND cantidad <= 1000000000),
  CONSTRAINT ck_recd_costo     CHECK (costo_unitario >= 0)
);

-- Ahora que existen las recepciones, se enlazan con los movimientos de ingreso
ALTER TABLE movimientos
  ADD CONSTRAINT fk_mov_recepcion FOREIGN KEY (id_empresa, id_recepcion) REFERENCES recepciones (id_empresa, id_recepcion);
