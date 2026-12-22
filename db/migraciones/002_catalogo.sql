-- =====================================================================
-- QASO SYSTEM · Migración 002 · Catálogo
-- Unidades, grupos, bodegas y productos (todos por empresa).
--
-- Las llaves foráneas compuestas (id_empresa, id_...) hacen que la propia
-- base de datos impida mezclar datos de empresas distintas: por ejemplo,
-- un producto no puede usar una unidad de otra empresa.
-- =====================================================================

CREATE TABLE unidades (
  id_unidad   SMALLINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  id_empresa  INT UNSIGNED NOT NULL,
  nombre      VARCHAR(40)  NOT NULL,
  CONSTRAINT uq_uni_nombre  UNIQUE (id_empresa, nombre),
  CONSTRAINT uq_uni_empresa UNIQUE (id_empresa, id_unidad),
  CONSTRAINT fk_uni_empresa FOREIGN KEY (id_empresa) REFERENCES empresas (id_empresa),
  CONSTRAINT ck_uni_nombre  CHECK (CHAR_LENGTH(TRIM(nombre)) >= 1)
);

CREATE TABLE grupos (
  id_grupo    SMALLINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  id_empresa  INT UNSIGNED NOT NULL,
  nombre      VARCHAR(60)  NOT NULL,
  CONSTRAINT uq_grp_nombre  UNIQUE (id_empresa, nombre),
  CONSTRAINT uq_grp_empresa UNIQUE (id_empresa, id_grupo),
  CONSTRAINT fk_grp_empresa FOREIGN KEY (id_empresa) REFERENCES empresas (id_empresa),
  CONSTRAINT ck_grp_nombre  CHECK (CHAR_LENGTH(TRIM(nombre)) >= 1)
);

-- Lugares donde se guarda la mercancía. Hoy cada empresa tiene "PRINCIPAL".
CREATE TABLE bodegas (
  id_bodega   INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  id_empresa  INT UNSIGNED NOT NULL,
  codigo      VARCHAR(20)  NOT NULL,
  nombre      VARCHAR(100) NOT NULL,
  direccion   VARCHAR(200) NULL,
  activo      BOOLEAN      NOT NULL DEFAULT TRUE,
  creado_en   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_bod_codigo  UNIQUE (id_empresa, codigo),
  CONSTRAINT uq_bod_empresa UNIQUE (id_empresa, id_bodega),
  CONSTRAINT fk_bod_empresa FOREIGN KEY (id_empresa) REFERENCES empresas (id_empresa),
  CONSTRAINT ck_bod_codigo  CHECK (CHAR_LENGTH(TRIM(codigo)) >= 1),
  CONSTRAINT ck_bod_nombre  CHECK (CHAR_LENGTH(TRIM(nombre)) >= 2)
);

-- Productos. El código es único dentro de cada empresa y no se cambia.
-- El stock NO se guarda aquí: se calcula con los movimientos (vistas de la migración 003).
CREATE TABLE productos (
  id_producto    INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  id_empresa     INT UNSIGNED      NOT NULL,
  codigo         VARCHAR(40)       NOT NULL,
  -- Código de barras o QR para el escaneo con la cámara
  codigo_barras  VARCHAR(64)       NULL,
  nombre         VARCHAR(100)      NOT NULL,
  id_unidad      SMALLINT UNSIGNED NOT NULL,
  id_grupo       SMALLINT UNSIGNED NOT NULL,
  stock_minimo   DECIMAL(14,2)     NOT NULL DEFAULT 0,
  activo         BOOLEAN           NOT NULL DEFAULT TRUE,
  creado_por     INT UNSIGNED      NULL,
  creado_en      DATETIME          NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_prd_codigo   UNIQUE (id_empresa, codigo),
  CONSTRAINT uq_prd_barras   UNIQUE (id_empresa, codigo_barras),
  CONSTRAINT uq_prd_empresa  UNIQUE (id_empresa, id_producto),
  CONSTRAINT fk_prd_empresa  FOREIGN KEY (id_empresa) REFERENCES empresas (id_empresa),
  CONSTRAINT fk_prd_unidad   FOREIGN KEY (id_empresa, id_unidad)  REFERENCES unidades (id_empresa, id_unidad),
  CONSTRAINT fk_prd_grupo    FOREIGN KEY (id_empresa, id_grupo)   REFERENCES grupos (id_empresa, id_grupo),
  CONSTRAINT fk_prd_usuario  FOREIGN KEY (id_empresa, creado_por) REFERENCES usuarios (id_empresa, id_usuario),
  CONSTRAINT ck_prd_codigo   CHECK (CHAR_LENGTH(TRIM(codigo)) >= 1),
  CONSTRAINT ck_prd_nombre   CHECK (CHAR_LENGTH(TRIM(nombre)) >= 2),
  CONSTRAINT ck_prd_minimo   CHECK (stock_minimo >= 0),
  INDEX ix_prd_nombre (id_empresa, nombre)
);
