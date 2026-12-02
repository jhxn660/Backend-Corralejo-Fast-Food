/**
 * Identidad visual de Corralejo Fast Food para TODOS los correos.
 * Cambia aquí colores, fuentes y logos; las plantillas (src/templates) lo leen de este archivo.
 * Los colores salen del logo y del banner.
 */
const brand = {
    name: 'Corralejo Fast Food',

    colors: {
        primary: '#FBA23E',      // Naranja de marca: franja superior y botón
        primaryDark: '#FA9429',  // Naranja de la línea del logo (acentos)
        dark: '#1A1A1A',         // Negro del logo: pie de página y texto del botón
        cream: '#FAF4EE',        // Crema del fondo del logo (el encabezado debe coincidir con él)
        pageBg: '#EFE8E0',       // Fondo alrededor de la tarjeta
        cardBg: '#FFFFFF',       // Fondo del cuerpo del mensaje
        text: '#2B2B2B',         // Texto principal
        muted: '#8A8178',        // Texto secundario (notas, pie)
        line: '#EADFD3',         // Líneas divisorias
        buttonText: '#1A1A1A'    // Texto del botón (el blanco sobre naranja casi no se lee)
    },

    // Los clientes de correo no cargan fuentes web de forma fiable: se usan fuentes del sistema.
    fontFamily: "'Helvetica Neue', Helvetica, Arial, sans-serif",

    // Imágenes (carpeta src/assets). Se adjuntan al correo como "inline" (cid), así se ven
    // incluso en localhost. Si EMAIL_ASSETS_URL está en el .env (p. ej. https://tusitio.com/email),
    // se usan desde esa URL pública en lugar de adjuntarse. Si un archivo no existe, la plantilla
    // lo omite (el logo se reemplaza por el nombre del local).
    logo: { file: 'logo-corralejo.png', cid: 'logo-corralejo', width: 200 },
    footerIcon: { file: 'fuego-blanco.png', cid: 'fuego-blanco', width: 30 }
};

export { brand };
