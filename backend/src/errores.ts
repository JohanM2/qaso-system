// Errores controlados de la aplicación. Su mensaje es apto para mostrarse al usuario;
// cualquier otro error se responde con un mensaje genérico y una referencia.

export class ErrorApp extends Error {
  constructor(
    public readonly estado: number,
    public readonly codigo: string,
    mensaje: string,
    public readonly extra?: Record<string, unknown>
  ) {
    super(mensaje);
    this.name = 'ErrorApp';
  }
}

export const MENSAJE_GENERICO = 'Algo salió mal y no se guardó. Vuelva a intentar; si vuelve a pasar, avise al administrador.';

export const errores = {
  solicitud: (mensaje: string, extra?: Record<string, unknown>) => new ErrorApp(400, 'SOLICITUD_INVALIDA', mensaje, extra),
  noAutenticado: () => new ErrorApp(401, 'NO_AUTENTICADO', 'Inicie sesión para continuar.'),
  sesionExpirada: () => new ErrorApp(401, 'SESION_EXPIRADA', 'Su sesión se cerró por seguridad. Vuelva a ingresar.'),
  credenciales: () => new ErrorApp(401, 'CREDENCIALES_INVALIDAS', 'Usuario o contraseña incorrectos.'),
  segundoFactor: () => new ErrorApp(401, 'SEGUNDO_FACTOR_REQUERIDO', 'Escriba el código de 6 números que muestra la aplicación de códigos de su celular.'),
  prohibido: () => new ErrorApp(403, 'SIN_PERMISO', 'Su rol no tiene permiso para hacer esto. Si lo necesita, pídaselo a un administrador.'),
  cambioClave: () => new ErrorApp(403, 'CAMBIO_CLAVE_REQUERIDO', 'Su contraseña es temporal. Cámbiela en «Mi cuenta» para continuar.'),
  dosPasosRequerido: () => new ErrorApp(403, 'DOS_PASOS_REQUERIDO', 'Su rol exige la verificación en dos pasos. Actívela en «Mi cuenta» para continuar.'),
  origen: () => new ErrorApp(403, 'ORIGEN_NO_PERMITIDO', 'No se aceptó porque llegó desde otra página. Recargue QASO SYSTEM y vuelva a intentar.'),
  noEncontrado: (mensaje = 'No encontramos lo que busca. Puede que ya no exista o que el enlace esté mal.') => new ErrorApp(404, 'NO_ENCONTRADO', mensaje),
  conflicto: (mensaje: string) => new ErrorApp(409, 'CONFLICTO', mensaje),
  sesionCambiada: () => new ErrorApp(409, 'SESION_CAMBIADA', 'La sesión cambió en otra pestaña de este navegador. Esta pestaña se actualiza con el usuario actual.'),
  demasiados: (mensaje = 'Hubo demasiados intentos seguidos. Espere un minuto y vuelva a intentar.') => new ErrorApp(429, 'DEMASIADAS_SOLICITUDES', mensaje)
};
