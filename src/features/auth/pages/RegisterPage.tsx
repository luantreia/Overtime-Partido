import { useEffect } from 'react';
import { REGISTRO_URL } from '../../../shared/utils/publicUrl';

/** La cuenta se crea en Public. Esta ruta queda sólo para quien tenga guardado el link viejo. */
const RegisterPage = () => {
  useEffect(() => {
    window.location.replace(REGISTRO_URL);
  }, []);

  return (
    <p className="p-6 text-center">
      Te llevamos a crear tu cuenta… <a href={REGISTRO_URL} className="underline">Ir ahora</a>
    </p>
  );
};

export default RegisterPage;
