                           int
                       printf ( const
                   char * , ... ) ,/*..*/
               putchar ( int ) , usleep (/**/
           unsigned ) , atoi ( const char * ) ;
       double sin ( double ) , cos ( double ) , fabs
   ( double ) ; void * memset ( void * , int , unsigned
    long ) ; int main ( int n , char * * a ) { float z [
1760    ] , A , c , s , u , v , p [ 3 ] , m [ 3 ] ,     q ,t
=0,X,Y,Z    , N , L ; char b [ 1760 ] ; int k ,     f, o,x,y
,i=n>1?atoi(    a [ 1 ] ) : - 1 ; for (/*.*/    printf (/**/
"\x1b[2J");i--;t    += .012 ) { memset (    b,32, 1760 );
memset(z,0,7040);q=t    - ( int ) t     ;q=q<.5?0:q*2-1 ; q
*=q*(3-2*q);A=((int)t+q)    *       1.5708;c= cos(A);s=sin(
A);for(f=6;f--;)for(u=-1;u<1    ;u+=.015) for(v=-1;v<1; v+=
.015){k=f%3;m[0]=m[1]=m[2]=0;  m[k]=p[k]=f < 3? 1: /*@*/ - 1
;p[(k+1)%3]=u;p[(k+2)%3]=v;X=  c* p[0] +s *p[ 2];Y= p[1] ; Z
=c*p[2]-s*p[0];N=c*m[0]+s*m[2  ]; L= c*m [2] -s*m[0];if(N+m[
1]+L>0){x=40+(X-Z)*8.5;y=11-(  2* Y-X- Z) *2.45 ;o = x+80*y;
q=X+Y+Z+5+(fabs(u)>.96||fabs(  v)>.96)*.2; if (y >=0&&y<22&&
x>=0&&x<80&&q>z[o]){z[o]=q;L=  .33+.34*N + .11*m[1]+.67* L;
o[b]=fabs(u)>.96||fabs(v)>.96  ?35:fabs(u- .03 )<.1&& fabs(v
   +.62)<.12&&!f?64:((int)(u*  29 +31)*57^( int)(v*31+37)
       *93+f)%41?".,-~:;=!"[(  int)(L*7)]:42; } } }
           for(printf("\x1b["  "H") , k =0 ;k<
               1760;k++)/*.*/  putchar(k %80?
                   b[k]:10);   usleep(
                       30000)  ;} }

/* cc cube.c -o cube -lm && ./cube */
