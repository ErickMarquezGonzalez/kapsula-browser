'use strict';
// Arranca Kapsula con una prueba de punta a punta cargada antes (ver package.json → test:e2e).
// «electron test/e2e/app» = Rastro; «electron test/e2e/app agente» = herramientas del agente.
require(process.argv.includes('agente') ? '../agent.e2e.js' : process.argv.includes('funciones') ? '../features.e2e.js' : '../rastro.e2e.js');
require('../../../src/main/main.js');
