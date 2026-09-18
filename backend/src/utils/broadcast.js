const clients = new Set();

function addClient(ws) {
  clients.add(ws);
  ws.on('close', () => clients.delete(ws));
}

function broadcast(event, data, tenantId = null) {
  const message = JSON.stringify({ event, data, tenantId });
  for (const client of clients) {
    if (client.readyState !== 1) continue;
    if (tenantId && client.tenantId && client.tenantId !== tenantId) continue;
    client.send(message);
  }
}

module.exports = { addClient, broadcast, clients };
