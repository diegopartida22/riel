-- El logo de un proyecto: una data URL PNG de 64 px como mucho, dentro de la propia fila.
-- En la fila y no como ruta a un archivo para que viaje con el export: un respaldo restaurado
-- en otra máquina no tendría el archivo al que apuntar.
ALTER TABLE projects ADD COLUMN logo TEXT;
