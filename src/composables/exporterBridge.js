// Tutto ciò che serve per importare i dati dell'exporter, in un unico chunk caricato
// solo quando ci sono dati da importare (useProfiles → loadImporter).
export { applyExportToProduction } from './exporterImport';
export { recordExporterSnapshot } from './syncReport';
