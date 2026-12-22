import { analyze } from "./rtl";
self.onmessage = async ({data}) => {
  try {
    self.postMessage(await analyze(data.design,data.reference,JSON.parse(data.vectors)));
  } catch(error) {
    self.postMessage({error:String(error)});
  }
};
