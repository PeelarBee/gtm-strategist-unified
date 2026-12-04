# GTM Strategist en tu Mac

Abrí `Abrir GTM.command` con doble clic. La app se abre en http://127.0.0.1:4317. Mantené esa ventana de Terminal abierta mientras la usás.

Podés crear empresas, proyectos, notas y planes. Se guardan en la carpeta `data` junto a la app.

Para habilitar los análisis, copiá `.env.example` a `.env` y agregá tu clave de Anthropic después de `ANTHROPIC_API_KEY=`. Podés definir `ANTHROPIC_MODEL` con el identificador de un modelo disponible en tu cuenta. Reiniciá el servidor después de cambiarlo. No compartas `.env`.

La conexión de IA conserva el proveedor del código original. Requiere una clave de API propia; la suscripción de ChatGPT no configura esa conexión.
