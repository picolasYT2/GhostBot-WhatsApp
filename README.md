# Ghost Bot Android 0.9.1 por Picolas

Integración de Ghost-BOT-BETA, revisión 5b5cdaa, con Baileys 7.1.1. APK para Android ARM64. `.menu` muestra el catálogo de comandos en grupos y privados. `.menu cats` abre el selector de categorías. El comando `.as` crea stickers con audio.

## Panel Android

Tras vincular WhatsApp, el panel muestra el estado del bot, controles de encendido y una lista de subbots con su foto y número. Las credenciales siguen en el directorio de trabajo privado y los subbots con registro previo arrancan con el bot principal. El seguimiento automático se configura con un enlace de canal desde el panel y se aplica únicamente a los subbots que estén conectados. El panel muestra el resultado de cada cuenta.

## Ghost Bot Panel 0.4.0

El panel usa una interfaz monocromática con superficies translúcidas. Incluye Start, Stop, tiempo activo, mensajes procesados, comandos ejecutados, RAM y plugins. El tiempo activo comienza al arrancar el servicio Android. Los contadores se reinician al arrancar el motor.

Paquete Android `yt.picolas.ghost.androidapp`. Se instala en paralelo a Ghost Bot 0.3.x y se vincula como un nuevo dispositivo. Para que futuras actualizaciones se instalen sobre esta versión, usá la misma clave privada de firma de Ghost Bot Panel. La clave se conserva por separado del código y del APK.

## Menú y Gemini

`.menu` y `.menu2` muestran el catálogo de Ghost Bot con banner, marcos, alias, descripciones y ejemplos disponibles. `.menu cats` muestra el índice y el botón **Ver categorías** en grupos. `.menu descargas` abre esa categoría. Los adornos se adaptaron de [YukiBot-MD](https://github.com/iamDestroy/YukiBot-MD), cuya licencia MIT se conserva en `bot/assets/YukiBot-MD-LICENSE.txt`.

### Consultas de IA

- `.ai Explicame qué es un eclipse` elige un proveedor automáticamente. Prioriza Gemini para consultas generales o búsquedas, ChatGPT para redacción, y DeepSeek o Nemotron para programación y matemática.
- `.gemini` abre Gemini Web en modo invitado. `.gpt` usa el proxy público enlazado por [chatgpt-proxy](https://github.com/lordmacu/chatgpt-proxy).
- `.deepseek` llama a DeepSeek V4.1 Flash por [OVHcloud AI Endpoints](https://www.ovhcloud.com/en/public-cloud/ai-endpoints/catalog/). La app verifica el modelo devuelto.
- `.nemotron` o `.nvidia` llama a NVIDIA Nemotron 3.5 Lightning por [Kilo Gateway](https://kilo.ai/docs/gateway).
Duck.ai está disponible para `.claude` (Claude Haiku 5.5).

En Android, Ghost Bot Panel abre Duck.ai con el WebView del sistema y pasa las consultas al bot mediante archivos temporales privados en el dispositivo. Cada consulta empieza en un chat nuevo y el bot verifica el modelo elegido antes de devolver la respuesta. Encendé el bot y usá `.claude`. Duck.ai requiere conexión a Internet. Si muestra un aviso, revisalo desde **Opciones de IA → Abrir Duck.ai**.

**Panel → Opciones de IA** muestra el resultado, la demora y la fecha de la última prueba de cada proveedor. Para probar Claude, el bot tiene que estar encendido.

### Ghost Agent

- `.agent Creame una web de gatos` entrega archivos como documentos por WhatsApp. Para revisarlos, respondé a un mensaje o archivo de tu agente en ese chat, o escribí, por ejemplo, `.agent Agregale animaciones`. `.agent archivos` reenvía el proyecto actual y `.agent nuevo` borra tu historial del agente en ese chat.
- El bot guarda una conversación por cuenta vinculada, chat y participante en el teléfono. En grupos cualquiera puede ver los mensajes y archivos públicos del chat. El agente envía el contexto de esa conversación a Nemotron por Kilo Gateway o, si no responde, a Gemini invitado. Entrega sitios estáticos y archivos de texto o código como HTML, CSS, JS, JSON, CSV y Markdown. Admite hasta seis archivos por proyecto y conserva las últimas seis interacciones. Los archivos se envían como documentos y se pueden abrir localmente.

## Generar imágenes

Escribí `.crearimagen un fantasma viendo una aurora boreal` en WhatsApp. También podés usar `.dibujar` o `.imagine`. El bot manda la descripción a [AI Horde](https://aihorde.net/api/) en modo invitado y envía la imagen como foto al chat del pedido. No requiere cuenta ni configuración en Android. El generador usa una cola de voluntarios y admite un pedido a la vez. Si el resultado tarda más de tres minutos, el bot avisa y cancela el pedido.

## Respuestas de WhatsApp

`.ai` edita un único mensaje de carga y lo reemplaza por la primera parte de la respuesta. Convierte tablas y sugerencias al formato de WhatsApp y adjunta las imágenes disponibles si el servidor devuelve archivos o enlaces compatibles. La prueba de invitado incluye una imagen real de la Nebulosa de Orión que Gemini devolvió como referencia de un adjunto.

`.menu2` usa el mismo formato de `.menu` y admite el nombre de la categoría, por ejemplo `.menu2 media`.

## Destino de las respuestas

El bot usa el chat del comando como destino de las respuestas. Solo emplea el número de la cuenta vinculada para responder a un chat propio que WhatsApp identificó como tal. Los chats privados con otras personas y los grupos conservan su destino original.

## Comandos de la versión 0.5.5

- **Estudio:** respondé a un mensaje con `.resumir`, `.traducir en` o `.flashcards`. El texto citado se procesa con Gemini en modo invitado.
- **Grupos:** `.bienvenida Hola @usuario`, `.despedida activar`, `.reglas`, `.setreglas Texto`, `.antilink activar`, `.admins`, `.cerrargrupo` y `.abrirgrupo`. El bot tiene que ser administrador para distinguir su propia invitación de las de otros grupos y para cambiar quién puede enviar mensajes. Antilink avisa a los administradores en el grupo.
- **Juegos:** `.horoscopo leo` muestra un mensaje recreativo del día. `.ranking` guarda un punto por acierto en `.acertijo`, `.math` o `.moneda` con una elección, y por ganar en `.ppt`.
- **Utilidades:** `.temporizador 5m` avisa en el chat y `.temporizador cancelar` cancela el aviso. `.afk Estudiando` avisa en el grupo al mencionar a la persona ausente y termina cuando vuelve a escribir. `.ayudacomando ai` muestra el uso y los alias.

Las reglas, los mensajes de bienvenida y despedida, el ajuste antilink y los puntajes se guardan en el teléfono. Los temporizadores y las ausencias se mantienen mientras el bot está encendido.

## Actualizaciones del motor

Ghost Bot Panel comprueba las actualizaciones del motor al arrancar y cada 30 minutos mientras la cuenta principal esté conectada. En 0.10.0, **Buscar actualización del bot** permite buscar desde el panel, con el bot encendido o apagado. Si el bot está conectado, aplica la revisión firmada y reinicia el motor. Si está apagado, la aplica en el próximo inicio. Desde la cuenta principal también podés usar `.actualizar`. Sin red, el panel usa el motor disponible en el teléfono.

La edición 0.10.0 (`yt.picolas.ghost.androidapp.v3`) se instala junto a 0.9.9 y requiere vincular WhatsApp en el panel nuevo. Los datos de 0.9.9 quedan en su instalación. El canal firmado de 0.10.0 es `updates/latest-android-100.json`.

En el Panel 0.9.6, **Configurar grupo oficial** guarda una invitación de WhatsApp. Los subbots vinculados la usan al conectarse. El panel muestra cuántos se unieron y cuántos esperan aprobación.

En el Panel 0.9.5, **Borrar sesión del bot principal** detiene el motor, borra las credenciales locales del bot principal y vuelve a mostrar las opciones de vinculación por QR o número. El vínculo viejo se puede quitar desde **Dispositivos vinculados** en WhatsApp.

Para publicar una actualización, incrementá el número de revisión y generá un paquete firmado con la misma clave que firma el APK. El certificado público va en `bot/update/public.pem` y la clave privada se usa localmente.

```bash
openssl pkcs12 -in /ruta/firma.p12 -nocerts -noenc \
  | node scripts/make-update.mjs 57
```

Publicá el código y `updates/latest-android-100.json` en `main`. Los cambios al panel, al mecanismo de actualización o a las dependencias nativas se distribuyen con otro APK.

## Compilar

En Linux x86_64, instalá JDK, Node.js, Android SDK 35 y Build Tools 35.0.0. El script también usa Python 3.11 o posterior, curl, dpkg-deb, readelf, patchelf y zip. Configurá ANDROID_SDK_ROOT y ejecutá `bash build-apk.sh`. El script descarga las herramientas nativas y dependencias del repositorio de Termux durante la compilación. La aplicación instala esas herramientas dentro de su propio paquete y ejecuta el bot localmente.

La firma se genera localmente en `build/local-signing.p12`. Usá GHOST_SIGNING_KEY, GHOST_SIGNING_ALIAS y GHOST_SIGNING_PASSWORD para compilar con una clave existente.

Fuentes originales del bot: https://github.com/picolasYT/Ghost-BOT-BETA
Recetas de las herramientas ARM64: https://github.com/termux/termux-packages

Para vincular un subbot desde WhatsApp, mandá `.code` en privado. Si WhatsApp no muestra el número, usá `.code 5491123456789` con el número internacional real de la cuenta que vas a vincular.

Desde la versión 0.7.4, `.code` espera el primer QR de Baileys y después solicita un código usando el flujo de YukiBot-MD. `.qr` o `.code qr` envía un QR en un chat privado para mostrar en otra pantalla y escanear con el WhatsApp del número solicitado. Si WhatsApp no muestra tu número, usá `.qr <número con código de país>`. En grupos, `.qr` te indica por privado cómo pedir el QR. El bot intenta borrar sus mensajes de vínculo después de un minuto.
Ghost Bot procesa los pedidos de `.code` de a uno y agrupa los repetidos por número. Si WhatsApp limita el pedido, el bot respeta el plazo informado o espera dos minutos cuando no recibe un plazo. Hace un reintento en segundo plano para pausas de hasta cinco minutos. Si el límite continúa, avisa cuándo volver a pedirlo. La cola se mantiene en memoria mientras el motor sigue activo. Usá `.code stop` para cancelar tu solicitud pendiente.

`.ytmp4` y `.play` descargan MP4 con [YTDownloader](https://ytdownloader.tech). `.play <búsqueda>` elige automáticamente el primer video de YouTube. Si YTDownloader falla, el bot prueba [VidsSave](https://vidssave.com). Para el acceso autorizado a su API, un operador puede definir `GHOST_VIDSSAVE_AUTH` en el entorno. Si ambos servicios rechazan la descarga, el bot pasa el enlace original para abrirlo en VidsSave. `.ytmp3` sigue usando YtMP4 para convertir audio.

`.mp4` es un alias de `.ytmp4`. Las descargas de YouTube muestran una ficha con título, canal, duración, vistas, publicación y enlace. El bot procesa dos descargas en paralelo y deja los pedidos adicionales en cola.

`.tiktok música para despedida de promoción 26` busca videos públicos de TikTok y envía el primer resultado que logra descargar. También acepta enlaces directos. Si el MP4 supera 30 MiB, se envía como documento de hasta 2 GB cuando el bot está conectado por Baileys. `.fb <enlace>` descarga videos y reels públicos de Facebook. Ambos comandos editan el mismo mensaje para indicar el estado de la descarga.

`.manga <título>` busca en MangaDex. `.manga caps <enlace o ID del manga> [idioma] [página]` muestra los capítulos, con las dos variantes de español por defecto. Podés indicar `en` para inglés, `es` para español, `es-la` para latino o `auto` para las dos variantes. `.manga descargar <enlace o ID del capítulo>` envía un ZIP con las páginas en orden y los créditos de MangaDex y la traducción. El límite por capítulo es de 24 MB.

`.ig <enlace>` envía el contenido de publicaciones y reels públicos usando [Social Downloader](https://www.socialdownloader.space). `.pin gatos` busca hasta cinco archivos y los envía en un álbum de WhatsApp con sus enlaces de descarga. `.pin <enlace>` también admite pines individuales de Pinterest y enlaces cortos de `pin.it`.

## DuckAPI en instalaciones de escritorio

El contenedor opcional en `deploy/duckapi` se puede usar con instalaciones Node de escritorio. Configurá `DUCKAPI_URL` y, si corresponde, `DUCKAPI_KEY`. Android usa su WebView integrado.


### Archivos y audio

- `.agent zip` envía en un archivo comprimido los archivos guardados del proyecto.
- `.transcribir` convierte un audio de hasta tres minutos a texto. Envía el audio al servicio público [Whisper Large V3](https://huggingface.co/spaces/hf-audio/whisper-large-v3).
- `.voz` usa [Edge TTS](https://github.com/andresayac/edge-tts) con la voz argentina Elena. El texto se envía al servicio de voz de Microsoft. Podés escribirlo junto al comando o responder a un mensaje.
- `#s+a`, `.as` y `.sa` crean stickers con audio de hasta una hora. Los videos de hasta dos minutos pueden conservar la animación con FPS adaptativos. Los videos más largos usan una portada fija. El contenido visual se recorta desde el centro a formato 1:1. Las imágenes adjuntas tienen un límite de 24 MiB y los archivos de audio o video admiten hasta 2 GB, sujeto al tamaño que WhatsApp permita adjuntar. Los stickers guardan el enlace al canal oficial en su información. Los stickers estáticos también muestran la marca «Creado por Ghost Bot».
- `.promo 10m` activa la invitación periódica para vincular un subbot en el grupo actual. Un administrador puede cambiar el intervalo o desactivarla con `.promo off`. Con `.promo estado` se consulta la configuración del grupo.
- Los administradores pueden usar `.mute @usuario 10m`, `.unmute @usuario`, `.kick @usuario`, `.advert @usuario motivo`, `.warns @usuario` y `.unwarn @usuario`; también pueden responder al mensaje del integrante. `.close` y `.open` cambian quién puede escribir en el grupo. `.del` elimina el mensaje citado. Para borrar mensajes, silenciar, expulsar o cambiar quién puede escribir, Ghost Bot debe ser administrador.
- `.adminai on` activa en el grupo la detección de respuestas automáticas de otros bots a comandos recientes. Si el comando también existe en Ghost Bot, cuenta solo cuando la persona menciona al otro bot o responde a uno de sus mensajes. Cada detección confirmada aplica 10 minutos de silencio y un aviso privado; la tercera expulsa al integrante. `.adminai estado` muestra el estado y `.adminai off` desactiva la detección. La IA recibe indicadores del formato de la respuesta, sin texto del chat ni identificadores.
- `.bots` permite a los administradores listar la cuenta oficial y los subbots vinculados que están en el grupo, junto con otros bots detectados por sus respuestas recientes. Envía a estos últimos un aviso privado para que se vinculen por `.code`. Envía como máximo un aviso por cuenta y grupo cada 24 horas.
- `.as <enlace de TikTok>` crea el sticker desde un video público de hasta una hora. Acepta enlaces completos y cortos de TikTok de hasta 24 MiB.
- Las solicitudes de stickers con audio entran en una cola automática y muestran su avance en un mensaje que se va editando.

## Ghost Bot en Render

La rama `render` usa el motor de Ghost Bot con Docker, Node 24, FFmpeg, WebP y yt-dlp. El Blueprint crea un servicio **Starter** con un disco de 1 GB en `/app/bot/data` para guardar la sesión principal, los subbots y los datos de los comandos. Render aplica automáticamente los cambios publicados en esa rama.

1. En Render, creá un Blueprint con este repositorio y la rama `render`.
2. Abrí la URL HTTPS del servicio. El usuario es `admin` y la contraseña es el valor generado de `GHOST_PANEL_PASSWORD` en **Environment**.
3. En WhatsApp, entrá a **Dispositivos vinculados → Vincular un dispositivo** y escaneá el QR del panel. Probá `.ping`, `.ai`, `.play`, `.ytmp3` y `.code` en privado. Podés configurar `OWNER_NUMBER` con el número internacional sin el signo +.

`/health` responde antes de que se vincule WhatsApp. El panel, el QR y los demás endpoints requieren la contraseña. El QR de la cuenta principal se muestra en el panel y se elimina al conectarse. Los subbots se cargan desde el disco cuando vuelve la conexión principal.

El bot usa sus proveedores actuales de IA y el servicio DuckAPI existente. En el workspace de Picolas, Render vincula la credencial de ese servicio al sincronizar el Blueprint. Los modelos invitados pueden limitar las solicitudes o cambiar. Cuando un proveedor de un comando de IA falla, Render permite que el bot intente Nemotron o ChatGPT e indique el proveedor que respondió. `DUCKAPI_URL` admite otro servidor compatible y `DUCKAPI_KEY` es opcional si ese servidor requiere autenticación. Un operador puede indicar otro endpoint OpenAI-compatible con `GHOST_GEMINI_URL` y `GHOST_GEMINI_MODEL`, o usar las variables equivalentes con prefijos `GHOST_GPT`, `GHOST_DEEPSEEK` y `GHOST_NEMOTRON`. El sufijo opcional `_KEY` se configura únicamente cuando el endpoint lo requiere.

El bot conserva los proveedores de descargas del motor Android y prueba yt-dlp como alternativa para MP4 y MP3 en Render. Si falla la descarga directa de MP3, extrae el audio de un MP4 disponible. Los archivos se preparan en una carpeta temporal y se eliminan después del envío. Si un proveedor de descargas requiere una autorización válida para VidsSave, podés configurarla en `GHOST_VIDSSAVE_AUTH`.
