
import { createHash, timingSafeEqual } from 'node:crypto';

const hash = s => createHash('sha256').update(s).digest();

const reply = (status, body) => Response.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store' }
});

export async function POST(request) {
    const secret = process.env.JARVIS_ACCESS_TOKEN;
    const key = process.env.OPENAI_API_KEY;

    if (!secret || secret.length < 32 || !key) {
        return reply(503, {
            error: 'Configuración del servidor incompleta.'
        });
    }

    const auth = request.headers.get('authorization') || '';

    if (!timingSafeEqual(hash(auth), hash('Bearer ' + secret))) {
        return reply(401, { error: 'Acceso denegado.' });
    }

    let body;

    try {
        const raw = await request.text();

        if (raw.length > 24000) {
            return reply(413, {
                error: 'Solicitud demasiado extensa.'
            });
        }

        body = JSON.parse(raw);

    } catch {
        return reply(400, { error: 'Solicitud inválida.' });
    }

    const messages = body?.messages;

    if (
        !Array.isArray(messages) ||
        messages.length < 1 ||
        messages.length > 12 ||
        messages.at(-1)?.role !== 'user' ||
        messages.some(m =>
            !m ||
            !['user', 'assistant'].includes(m.role) ||
            typeof m.content !== 'string' ||
            !m.content.trim() ||
            m.content.length > 2000
        )
    ) {
        return reply(400, { error: 'Conversación inválida.' });
    }

    try {
        const result = await fetch(
            'https://api.openai.com/v1/responses',
            {
                method: 'POST',
                headers: {
                    Authorization: 'Bearer ' + key,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    model: process.env.OPENAI_MODEL || 'gpt-6',
                    instructions: 'Eres JARVIS, asistente personal de Gael. Responde en español, con precisión, cordialidad y humor seco ocasional. Puedes llamarlo señor. No inventes capacidades ni afirmes haber ejecutado acciones externas. No tienes acceso a Windows ni a herramientas externas.',
                    input: messages.map(({ role, content }) => ({
                        role,
                        content
                    })),
                    max_output_tokens: 600,
                    store: false
                }),
                signal: AbortSignal.timeout(25000)
            }
        );

        if (!result.ok) {
            return reply(502, {
                error: 'OpenAI rechazó la solicitud (HTTP ' +
                    result.status +
                    '). Revisa saldo, permisos y modelo.'
            });
        }

        const data = await result.json();

        const text = (data.output || [])
            .filter(x => x.type === 'message')
            .flatMap(x => x.content || [])
            .filter(x => x.type === 'output_text')
            .map(x => x.text)
            .join('\n');

        return text
            ? reply(200, { text })
            : reply(502, {
                error: 'El modelo no devolvió texto.'
            });

    } catch {
        return reply(502, {
            error: 'No se pudo conectar con OpenAI.'
        });
    }
}
