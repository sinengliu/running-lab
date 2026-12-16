# Local spreadsheet worker

The static bundle runs only in a dedicated worker. Rebuild in an empty temporary directory with Node 24.

```sh
npm install --ignore-scripts read-excel-file@9.3.29 write-excel-file@4.1.17 esbuild@0.27.4
echo "export {default as read} from 'read-excel-file/web-worker'; export {default as write} from 'write-excel-file/browser';" > excel.js
node_modules/.bin/esbuild excel.js --bundle --minify --global-name=Excel --outfile=excel.js.tmp
mv excel.js.tmp excel.js
```

Licenses for the readers, writer, worker-f, fflate and embedded saxen are included here.

For the XML track reader, bundle saxen@12.1.0 separately with
`node_modules/.bin/esbuild node_modules/saxen/dist/index.js --bundle --global-name=Saxen --minify --outfile=saxen.js`.
