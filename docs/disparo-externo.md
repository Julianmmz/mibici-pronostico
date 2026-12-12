# Disparo externo de la recolección

El cron de GitHub Actions (`*/5 * * * *` en `collect.yml`) es "best effort": en horas de mucha carga se
atrasa o se saltea corridas, y en repos nuevos puede tardar en arrancar. Para que la recolección sea
puntual, un servicio externo ([cron-job.org](https://cron-job.org), gratuito) dispara el workflow cada 5
minutos con la API de GitHub. El cron de GitHub queda como respaldo: si los dos coinciden no pasa nada,
porque el recolector no guarda nada cuando el feed no cambió y el grupo de concurrencia evita que se pisen.

## 1. Token de GitHub (solo para disparar el workflow)

En <https://github.com/settings/personal-access-tokens/new> (token _fine-grained_):

- **Token name:** `cron-job.org mibici-pronostico`
- **Expiration:** la más larga que permita (anotar la fecha para renovarlo)
- **Repository access:** _Only select repositories_ → `mibici-pronostico`
- **Permissions → Repository permissions → Actions:** _Read and write_ (Metadata: Read se agrega solo)

Nada más: con ese token solo se pueden manejar los workflows de este repo, no leer ni escribir código.

## 2. Tarea en cron-job.org

Crear una cuenta y un _cronjob_ nuevo:

- **URL:** `https://api.github.com/repos/Julianmmz/mibici-pronostico/actions/workflows/collect.yml/dispatches`
- **Ejecución:** cada 5 minutos
- **Avanzado:**
  - **Método:** `POST`
  - **Encabezados:**
    - `Authorization: Bearer <TOKEN>`
    - `Accept: application/vnd.github+json`
    - `X-GitHub-Api-Version: 2022-11-28`
    - `Content-Type: application/json`
    - `User-Agent: mibici-pronostico-cron`
  - **Cuerpo:** `{"ref":"main"}`
- **Notificaciones:** avisar si falla (por ejemplo, cuando venza el token).

La respuesta correcta es **204 No Content**. Un 401 es un token vencido o mal copiado; un 404, un token sin
acceso al repo o una URL mal escrita.

## 3. Verificar

En la pestaña Actions del repo tienen que aparecer corridas de "Recolectar datos" con evento
`workflow_dispatch` cada ~5 minutos, y commits `datos: …` en `main`.
