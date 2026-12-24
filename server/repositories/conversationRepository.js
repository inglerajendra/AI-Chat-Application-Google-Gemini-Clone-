import { getPool } from "../db/pool.js";

const CONVERSATION_COLUMNS =
  "id, session_id, title, created_at, updated_at";
const MESSAGE_COLUMNS =
  "id, conversation_id, role, content, created_at";

export function createConversationRepository(env = process.env) {
  return {
    async createConversation(sessionId, title) {
      const pool = getPool(env);
      const { rows } = await pool.query(
        `INSERT INTO conversations (session_id, title)
         VALUES ($1, $2)
         RETURNING ${CONVERSATION_COLUMNS}`,
        [sessionId, title]
      );
      return rows[0];
    },

    async listConversationsBySession(sessionId) {
      const pool = getPool(env);
      const { rows } = await pool.query(
        `SELECT
           c.id,
           c.session_id,
           c.title,
           c.created_at,
           c.updated_at,
           COUNT(m.id)::int AS message_count
         FROM conversations c
         LEFT JOIN messages m ON m.conversation_id = c.id
         WHERE c.session_id = $1
         GROUP BY c.id
         ORDER BY c.updated_at DESC, c.created_at DESC`,
        [sessionId]
      );
      return rows;
    },

    async getConversationWithMessages(conversationId, sessionId) {
      const pool = getPool(env);
      const convResult = await pool.query(
        `SELECT ${CONVERSATION_COLUMNS}
         FROM conversations
         WHERE id = $1 AND session_id = $2`,
        [conversationId, sessionId]
      );

      if (convResult.rows.length === 0) {
        return null;
      }

      const msgResult = await pool.query(
        `SELECT ${MESSAGE_COLUMNS}
         FROM messages
         WHERE conversation_id = $1
         ORDER BY created_at ASC, id ASC`,
        [conversationId]
      );

      return {
        ...convResult.rows[0],
        messages: msgResult.rows,
      };
    },

    async renameConversation(conversationId, sessionId, title) {
      const pool = getPool(env);
      const { rows } = await pool.query(
        `UPDATE conversations
         SET title = $3, updated_at = NOW()
         WHERE id = $1 AND session_id = $2
         RETURNING ${CONVERSATION_COLUMNS}`,
        [conversationId, sessionId, title]
      );
      return rows[0] || null;
    },

    async deleteConversation(conversationId, sessionId) {
      const pool = getPool(env);
      const { rowCount } = await pool.query(
        `DELETE FROM conversations
         WHERE id = $1 AND session_id = $2`,
        [conversationId, sessionId]
      );
      return rowCount > 0;
    },

    async addMessages(conversationId, sessionId, messages) {
      const pool = getPool(env);
      const client = await pool.connect();

      try {
        await client.query("BEGIN");

        const ownershipCheck = await client.query(
          `SELECT id
           FROM conversations
           WHERE id = $1 AND session_id = $2
           FOR UPDATE`,
          [conversationId, sessionId]
        );

        if (ownershipCheck.rows.length === 0) {
          await client.query("ROLLBACK");
          return null;
        }

        const inserted = [];
        for (const msg of messages) {
          const { rows } = await client.query(
            `INSERT INTO messages (conversation_id, role, content)
             VALUES ($1, $2, $3)
             RETURNING ${MESSAGE_COLUMNS}`,
            [conversationId, msg.role, msg.content]
          );
          inserted.push(rows[0]);
        }

        await client.query(
          `UPDATE conversations
           SET updated_at = NOW()
           WHERE id = $1 AND session_id = $2`,
          [conversationId, sessionId]
        );

        await client.query("COMMIT");
        return inserted;
      } catch (err) {
        await client.query("ROLLBACK").catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    },
  };
}
