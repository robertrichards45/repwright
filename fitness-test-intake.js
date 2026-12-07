'use strict';
const {verifySnapshot}=require('./fitness-test-preparation');
const {prepareIntake:prepare}=require('./public/fitness-test-intake-core');
function prepareIntake(snapshot,input){return prepare(verifySnapshot(snapshot),input);}
module.exports={prepareIntake};
