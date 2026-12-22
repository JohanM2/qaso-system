-- 1. Rol del operador de la plataforma
INSERT INTO roles (id_rol, nombre) VALUES (4, 'PLATAFORMA');

ALTER TABLE usuarios
  MODIFY COLUMN id_empresa INT UNSIGNED NULL,
  -- Solo los usuarios PLATAFORMA no tienen empresa, y todos los demás sí
  ADD CONSTRAINT ck_usr_plataforma CHECK ((id_rol = 4) = (id_empresa IS NULL));

DELIMITER //
-- 2. Un usuario no se pasa a otra empresa (ni sale de la plataforma o entra a ella)
CREATE TRIGGER usr_valida_cambio BEFORE UPDATE ON usuarios FOR EACH ROW
BEGIN
  IF NOT (NEW.id_usuario <=> OLD.id_usuario AND NEW.id_empresa <=> OLD.id_empresa) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Un usuario no se puede pasar a otra empresa';
  END IF;
END//
DELIMITER ;

-- 3. Datos de la empresa (aparecen en el menú y en la orden de compra impresa)
--    El NIT se guarda como "900123456-7" (con su dígito de verificación) y ya era único.
ALTER TABLE empresas
  ADD COLUMN direccion            VARCHAR(200) NULL,
  ADD COLUMN telefono             VARCHAR(30)  NULL,
  ADD COLUMN correo               VARCHAR(254) NULL,
  ADD COLUMN actualizado_en       DATETIME     NULL,
  ADD COLUMN inactivada_en        DATETIME     NULL,
  ADD COLUMN motivo_inactivacion  VARCHAR(250) NULL,
  ADD CONSTRAINT uq_emp_nombre   UNIQUE (nombre),
  ADD CONSTRAINT ck_emp_inactiva CHECK (activo = (inactivada_en IS NULL)),
  ADD CONSTRAINT ck_emp_motivo   CHECK (activo
                                        OR (motivo_inactivacion IS NOT NULL AND CHAR_LENGTH(TRIM(motivo_inactivacion)) >= 5));

DELIMITER //
CREATE TRIGGER emp_valida_cambio BEFORE UPDATE ON empresas FOR EACH ROW
BEGIN
  IF NOT (NEW.id_empresa <=> OLD.id_empresa AND NEW.creado_en <=> OLD.creado_en) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'El identificador y la fecha de creación de una empresa no se pueden cambiar';
  END IF;
END//

CREATE TRIGGER emp_sin_delete BEFORE DELETE ON empresas FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Las empresas no se pueden borrar; inactívela'//
DELIMITER ;

-- 4. Número consecutivo por empresa de traslados y recepciones.
--    Los disparadores que impiden modificarlos se quitan un momento para llenar la columna
--    y se crean de nuevo; el de traslados ahora protege también el número.
DROP TRIGGER tra_valida_cambio;
DROP TRIGGER rec_sin_update;

ALTER TABLE traslados   ADD COLUMN numero INT UNSIGNED NOT NULL DEFAULT 0 AFTER id_empresa;
ALTER TABLE recepciones ADD COLUMN numero INT UNSIGNED NOT NULL DEFAULT 0 AFTER id_empresa;

-- Hasta ahora el número visible era el id; se conserva para que nada cambie a la vista
UPDATE traslados   SET numero = id_traslado;
UPDATE recepciones SET numero = id_recepcion;

ALTER TABLE traslados   ADD CONSTRAINT uq_tra_numero UNIQUE (id_empresa, numero), ADD CONSTRAINT ck_tra_numero CHECK (numero > 0);
ALTER TABLE recepciones ADD CONSTRAINT uq_rec_numero UNIQUE (id_empresa, numero), ADD CONSTRAINT ck_rec_numero CHECK (numero > 0);

DELIMITER //
CREATE TRIGGER tra_valida_cambio BEFORE UPDATE ON traslados FOR EACH ROW
BEGIN
  IF OLD.estado <> 'EN_TRANSITO' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Un traslado recibido o anulado no se puede modificar';
  END IF;
  IF NOT (NEW.id_traslado <=> OLD.id_traslado AND NEW.id_empresa <=> OLD.id_empresa AND NEW.numero <=> OLD.numero
          AND NEW.id_bodega_origen <=> OLD.id_bodega_origen AND NEW.id_bodega_destino <=> OLD.id_bodega_destino
          AND NEW.fecha <=> OLD.fecha AND NEW.observaciones <=> OLD.observaciones
          AND NEW.id_usuario <=> OLD.id_usuario AND NEW.registrado_en <=> OLD.registrado_en) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Los datos del envío de un traslado no se pueden cambiar';
  END IF;
END//

CREATE TRIGGER rec_sin_update BEFORE UPDATE ON recepciones FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Las recepciones no se pueden modificar; registre un ajuste'//
DELIMITER ;

-- 5. Último número usado de cada documento en cada empresa.
--    Al insertar con numero = 0 se toma el siguiente; con un número explícito (por ejemplo
--    al restaurar un respaldo) el contador avanza hasta él. La fila del contador queda
--    bloqueada hasta el fin de la transacción, así dos registros simultáneos nunca toman
--    el mismo número ni dejan huecos, y nadie más necesita esa fila.
CREATE TABLE consecutivos (
  id_empresa  INT UNSIGNED NOT NULL,
  documento   ENUM('ORDEN_COMPRA','TRASLADO','RECEPCION') NOT NULL,
  ultimo      INT UNSIGNED NOT NULL,
  PRIMARY KEY (id_empresa, documento),
  CONSTRAINT fk_con_empresa FOREIGN KEY (id_empresa) REFERENCES empresas (id_empresa)
);

INSERT INTO consecutivos (id_empresa, documento, ultimo)
SELECT id_empresa, 'ORDEN_COMPRA', MAX(numero) FROM ordenes_compra GROUP BY id_empresa
UNION ALL SELECT id_empresa, 'TRASLADO', MAX(numero) FROM traslados GROUP BY id_empresa
UNION ALL SELECT id_empresa, 'RECEPCION', MAX(numero) FROM recepciones GROUP BY id_empresa;

DELIMITER //
CREATE PROCEDURE siguiente_numero(IN p_empresa INT UNSIGNED, IN p_documento VARCHAR(20), INOUT p_numero INT UNSIGNED)
BEGIN
  IF p_numero = 0 THEN
    INSERT INTO consecutivos (id_empresa, documento, ultimo) VALUES (p_empresa, p_documento, 1)
      ON DUPLICATE KEY UPDATE ultimo = ultimo + 1;
    SELECT ultimo INTO p_numero FROM consecutivos WHERE id_empresa = p_empresa AND documento = p_documento;
  ELSE
    INSERT INTO consecutivos (id_empresa, documento, ultimo) VALUES (p_empresa, p_documento, p_numero)
      ON DUPLICATE KEY UPDATE ultimo = GREATEST(ultimo, VALUES(ultimo));
  END IF;
END//

CREATE TRIGGER oc_numero BEFORE INSERT ON ordenes_compra FOR EACH ROW
BEGIN
  DECLARE v INT UNSIGNED DEFAULT NEW.numero;
  CALL siguiente_numero(NEW.id_empresa, 'ORDEN_COMPRA', v);
  SET NEW.numero = v;
END//

CREATE TRIGGER tra_numero BEFORE INSERT ON traslados FOR EACH ROW
BEGIN
  DECLARE v INT UNSIGNED DEFAULT NEW.numero;
  CALL siguiente_numero(NEW.id_empresa, 'TRASLADO', v);
  SET NEW.numero = v;
END//

CREATE TRIGGER rec_numero BEFORE INSERT ON recepciones FOR EACH ROW PRECEDES rec_valida
BEGIN
  DECLARE v INT UNSIGNED DEFAULT NEW.numero;
  CALL siguiente_numero(NEW.id_empresa, 'RECEPCION', v);
  SET NEW.numero = v;
END//
DELIMITER ;
