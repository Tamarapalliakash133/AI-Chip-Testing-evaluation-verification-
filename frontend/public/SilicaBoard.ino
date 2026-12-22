// Silica Serial v1: flash only to a compatible Arduino board you own.
// This example benchmarks the microcontroller itself, not a separate accelerator.
#include <Arduino.h>
#include <string.h>
static_assert(sizeof(float)==4, "Requires IEEE binary32");
const char HEX[]="0123456789abcdef";
char line[80];
unsigned used=0;
unsigned long lastHello=0;
void identify(){
  Serial.println("SILICA/1|Arduino-compatible board|Onboard MCU|matmul-2x2-f32");
  lastHello=millis();
}
int digit(char c){
  if(c>='0' && c<='9') return c-'0';
  if(c>='a' && c<='f') return c-'a'+10;
  return -1;
}
void handle(){
  if(used!=74 || line[0]!='M' || line[9]!=':') return;
  for(int i=1;i<74;i++) if(i!=9 && digit(line[i])<0) return;
  float v[8];
  for(int i=0;i<8;i++){
    uint32_t bits=0;
    for(int k=0;k<8;k++) bits=(bits<<4)|digit(line[10+8*i+k]);
    memcpy(&v[i],&bits,4);
  }
  Serial.write('R');
  Serial.write((const uint8_t*)line+1,9);
  for(int i=0;i<4;i++){
    int r=(i/2)*2,c=i%2;
    float value=v[r]*v[4+c]+v[r+1]*v[6+c];
    uint32_t bits;
    memcpy(&bits,&value,4);
    for(int k=28;k>=0;k-=4) Serial.write(HEX[(bits>>k)&15]);
  }
  Serial.println();
  lastHello=millis();
}
void setup(){ Serial.begin(115200); }
void loop(){
  if(millis()-lastHello>=1000) identify();
  while(Serial.available()){
    char c=Serial.read();
    if(c=='\n'){handle();used=0;}
    else if(c!='\r' && used<sizeof(line)) line[used++]=c;
  }
}
