/**
 * Copyright 2026 Sourcepole AG
 * All rights reserved.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import draco3d from 'draco3dgltf';
import fs from "fs";
import proj4 from "proj4";

import {NodeIO} from "@gltf-transform/core";
import {ALL_EXTENSIONS} from '@gltf-transform/extensions';
import {Matrix3, Matrix4, Vector3} from "three";


export default class ReprojectGLB {
    async process(inPath, outPath, targetCRS, transform, upAxis) {
        const glb = fs.readFileSync(inPath);

        // Reproject GLB blob
        const io = new NodeIO()
        .registerExtensions(ALL_EXTENSIONS)
        .registerDependencies({
            'draco3d.decoder': await draco3d.createDecoderModule(),
            'draco3d.encoder': await draco3d.createEncoderModule(),
        });
        let minx = +Infinity, maxx = -Infinity;
        let miny = +Infinity, maxy = -Infinity;
        let minz = +Infinity, maxz = -Infinity;

        const upAxisRot = upAxis == "Y" ? new Matrix4().fromArray([
            1, 0, 0, 0,
            0, 0, 1, 0,
            0, -1, 0, 0,
            0, 0, 0, 1
        ]) : new Matrix4().identity();

        const doc = await io.readBinary(glb);
        for (const node of doc.getRoot().listNodes()) {
            const mesh = node.getMesh();
            if (!mesh) continue;

            const nodeWorld = new Matrix4().fromArray(node.getWorldMatrix());
            const fullMatrix = new Matrix4()
                .copy(transform)
                .multiply(upAxisRot)
                .multiply(nodeWorld);
            const normalMatrix = new Matrix3().getNormalMatrix(fullMatrix);
            const transformOrigin = fullMatrix.elements.slice(12, 15);
            const [olon, olat, oh] = proj4("EPSG:4978", 'EPSG:4326', transformOrigin);
            const oProj = proj4('EPSG:4326', targetCRS, [olon, olat, oh]);

            for (const prim of mesh.listPrimitives()) {
                const posAccessor = prim.getAttribute('POSITION');
                const norAccessor = prim.getAttribute('NORMAL');

                const posArray = posAccessor.getArray();
                for (let i = 0; i < posArray.length; i += 3) {
                    const pECEF = new Vector3(...posArray.slice(i, i + 3)).applyMatrix4(fullMatrix);
                    const [lon, lat, h] = proj4("EPSG:4978", 'EPSG:4326', pECEF.toArray());
                    const pProj = proj4('EPSG:4326', targetCRS, [lon, lat, h]);
                    posArray[i] = pProj[0] - oProj[0];
                    posArray[i+1] = pProj[1] - oProj[1];
                    posArray[i+2] = pProj[2] - oProj[2];
                    minx = Math.min(minx, pProj[0]);
                    maxx = Math.max(maxx, pProj[0]);
                    miny = Math.min(miny, pProj[1]);
                    maxy = Math.max(maxy, pProj[1]);
                    minz = Math.min(minz, pProj[2]);
                    maxz = Math.max(maxz, pProj[2]);
                }

                if (norAccessor) {
                    const norArray = norAccessor.getArray();
                    for (let i = 0; i < norArray.length; i += 3) {
                        const n = new Vector3(...norArray.slice(i, i + 3)).applyMatrix3(normalMatrix).normalize();
                        norArray[i] = n.x;
                        norArray[i+1] = n.y;
                        norArray[i+2] = n.z;
                    }
                }
            }

            if (upAxis === 'Y') {
                node.setMatrix([
                    1, 0, 0, 0,
                    0, 0,-1, 0,
                    0, 1, 0, 0,
                    oProj[0], oProj[2], -oProj[1], 1
                ]);
            } else {
                node.setMatrix([
                    1, 0, 0, 0,
                    0, 1, 0, 0,
                    0, 0, 1, 0,
                    oProj[0], oProj[1], oProj[2], 1
                ]);
            }
        }
        // Fix for mesh materials being fully transparent
        for (const material of doc.getRoot().listMaterials()) {
            const color = material.getBaseColorFactor();
            color[3] = 1.0;
            material.setBaseColorFactor(color);
        }

        const newGlb = await io.writeBinary(doc);
        fs.writeFileSync(outPath, newGlb);

        return {minx, miny, minz, maxx, maxy, maxz};
    }
}
