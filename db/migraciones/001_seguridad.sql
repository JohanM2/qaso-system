-- =====================================================================
-- QASO SYSTEM · Migración 001 · Seguridad
-- Empresas, roles, usuarios, sesiones y auditoría.
--
-- Se puede abrir y ejecutar en MySQL Workbench sobre una base vacía
-- (seleccione antes la base: USE qaso_dev;). Normalmente la aplica
-- el ejecutor: npm run migrar (carpeta db/).
-- Convenciones: tablas y columnas en minúsculas; cada dato de negocio
-- pertenece a una empresa (id_empresa).
-- =====================================================================

-- Cada negocio que usa la aplicación. Hoy existe una sola.
CREATE TABLE empresas (
  id_empresa  INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  nombre      VARCHAR(100) NOT NULL,
  nit         VARCHAR(20)  NULL,
  activo      BOOLEAN      NOT NULL DEFAULT TRUE,
  creado_en   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_emp_nit    UNIQUE (nit),
  CONSTRAINT ck_emp_nombre CHECK (CHAR_LENGTH(TRIM(nombre)) >= 2)
);

CREATE TABLE roles (
  id_rol  TINYINT UNSIGNED PRIMARY KEY,
  nombre  VARCHAR(20) NOT NULL,
  CONSTRAINT uq_rol_nombre UNIQUE (nombre)
);

-- Usuarios. El nombre de usuario es único en todo el sistema (se inicia
-- sesión sin indicar la empresa). Cada usuario pertenece a una empresa.
CREATE TABLE usuarios (
  id_usuario          INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  id_empresa          INT UNSIGNED     NOT NULL,
  usuario             VARCHAR(30)      NOT NULL,
  nombre              VARCHAR(100)     NOT NULL,
  correo              VARCHAR(254)     NULL,
  id_rol              TINYINT UNSIGNED NOT NULL,
  -- Hash argon2id en formato PHC ($argon2id$v=19$...). NULL = no puede iniciar sesión.
  hash_clave          VARCHAR(255)     NULL,
  debe_cambiar_clave  BOOLEAN          NOT NULL DEFAULT FALSE,
  clave_cambiada_en   DATETIME         NULL,
  activo              BOOLEAN          NOT NULL DEFAULT TRUE,
  -- Bloqueo por intentos fallidos (antes estaba en la caché de Apps Script)
  intentos_fallidos   TINYINT UNSIGNED NOT NULL DEFAULT 0,
  bloqueado_hasta     DATETIME         NULL,
  -- Verificación en dos pasos (TOTP). El secreto se guarda cifrado por el backend.
  totp_secreto_cifrado VARBINARY(255)  NULL,
  totp_activo         BOOLEAN          NOT NULL DEFAULT FALSE,
  creado_en           DATETIME         NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ultimo_acceso       DATETIME         NULL,
  CONSTRAINT uq_usr_usuario UNIQUE (usuario),
  -- Permite que otras tablas exijan "usuario de la misma empresa"
  CONSTRAINT uq_usr_empresa UNIQUE (id_empresa, id_usuario),
  CONSTRAINT fk_usr_empresa FOREIGN KEY (id_empresa) REFERENCES empresas (id_empresa),
  CONSTRAINT fk_usr_rol     FOREIGN KEY (id_rol)     REFERENCES roles (id_rol),
  CONSTRAINT ck_usr_usuario CHECK (REGEXP_LIKE(usuario, '^[a-z0-9._-]{3,30}$', 'c')),
  CONSTRAINT ck_usr_nombre  CHECK (CHAR_LENGTH(TRIM(nombre)) >= 2),
  CONSTRAINT ck_usr_totp    CHECK (totp_activo = FALSE OR totp_secreto_cifrado IS NOT NULL)
);

-- Sesiones abiertas. El token nunca se guarda: solo su huella SHA-256.
-- Tiene dos límites: inactividad (ultima_actividad) y expiración absoluta (expira_en).
CREATE TABLE sesiones (
  id_sesion          BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  hash_token         BINARY(32)   NOT NULL,
  id_usuario         INT UNSIGNED NOT NULL,
  creada_en          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ultima_actividad   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expira_en          DATETIME     NOT NULL,
  segundo_factor_ok  BOOLEAN      NOT NULL DEFAULT FALSE,
  ip                 VARCHAR(45)  NULL,
  agente             VARCHAR(255) NULL,
  cerrada_en         DATETIME     NULL,
  motivo_cierre      VARCHAR(30)  NULL,
  CONSTRAINT uq_ses_token   UNIQUE (hash_token),
  CONSTRAINT fk_ses_usuario FOREIGN KEY (id_usuario) REFERENCES usuarios (id_usuario),
  CONSTRAINT ck_ses_expira  CHECK (expira_en > creada_en),
  INDEX ix_ses_usuario (id_usuario, cerrada_en),
  INDEX ix_ses_expira (expira_en)
);

-- Auditoría de solo inserción. Guarda usuario y rol como texto para que la
-- evidencia se conserve aunque el usuario cambie. No tiene llaves foráneas a
-- propósito: un evento nunca debe impedir ni depender de otros cambios.
CREATE TABLE auditoria (
  id_evento   BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  fecha       DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  id_empresa  INT UNSIGNED  NULL,
  id_usuario  INT UNSIGNED  NULL,
  usuario     VARCHAR(60)   NULL,
  rol         VARCHAR(20)   NULL,
  accion      VARCHAR(40)   NOT NULL,
  objeto      VARCHAR(60)   NULL,
  detalle     VARCHAR(1000) NULL,
  ip          VARCHAR(45)   NULL,
  INDEX ix_aud_empresa_fecha (id_empresa, fecha),
  INDEX ix_aud_fecha (fecha),
  INDEX ix_aud_accion (accion)
);

DELIMITER //
CREATE TRIGGER aud_sin_update BEFORE UPDATE ON auditoria FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'La auditoria no se puede modificar'//
CREATE TRIGGER aud_sin_delete BEFORE DELETE ON auditoria FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'La auditoria no se puede borrar'//
DELIMITER ;
