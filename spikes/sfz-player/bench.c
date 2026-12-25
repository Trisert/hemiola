// Linux native smoke test. Captures CPU for a single sustained sine, not a song.
#include <assert.h>
#include <dlfcn.h>
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <time.h>

typedef uint32_t (*render_fn)(const char*,size_t,const float*,size_t,uint32_t,uint32_t,
    uint8_t,uint8_t,float,float,float,float,uint32_t,float*,size_t);
static float sample[48000], stereo[96002], reference[96002];
int main(int argc,char **argv){
    if(argc!=2) return 2;
    void *lib=dlopen(argv[1],RTLD_NOW);
    if(!lib){fprintf(stderr,"%s\n",dlerror());return 2;}
    render_fn render=(render_fn)dlsym(lib,"sfz_player_render_stereo");
    int (*trap)(void)=dlsym(lib,"blood_last_trap_code");
    assert(render && trap);
    const char *map="<region> sample=one.wav pitch_keycenter=69\n";
    for(int mode=0;mode<3;mode++){
        int rate=mode==0?24000:48000, key=mode==2?72:69;
        for(int i=0;i<48000;i++) sample[i]=0.3f*sinf(6.283185307f*440*i/rate);
        for(int b=128;b<=2048;b*=4){
            clock_t start=clock();
            for(int run=0;run<8;run++){
                int rc=render(map,strlen(map),sample,48000,rate,48000,key,100,0,-0.5f,1,0,b,stereo,96002);
                assert(!trap() && !rc);
            }
            double ms=(clock()-start)*1000.0/CLOCKS_PER_SEC/8;
            double l=0,r=0,delta=0;
            if(b==128) memcpy(reference,stereo,sizeof stereo);
            for(int i=0;i<96002;i++){
                assert(isfinite(stereo[i]));
                delta=fmax(delta,fabs(stereo[i]-reference[i]));
                if(i%2) r+=stereo[i]*stereo[i]; else l+=stereo[i]*stereo[i];
            }
            assert(l>r && r>0);
            printf("%d Hz, key %d, block %d: %.3f ms CPU, max delta %.8g\n",rate,key,b,ms,delta);
        }
    }
    dlclose(lib);
}
