                                 int/*..*/
                             printf ( const
                         char *, ... ) , putchar (
                     int ) , usleep ( unsigned ) ,/**/
                 atoi ( const char *) ; double sin (/*..*/
             double ) , cos ( double ) , fabs ( double ) ;/**/
         void *memset ( void *, int , unsigned long ) ; float z [
     1760 ] , g [ 1760 ] , c , s , X , Y , Z , p [ 3 ] , T [ ] = { -
 .67 , .71 , 1 , -.35 , .43 , .86 , .01 , .19 , .76 , .24 , -.13 , .57 ,
     .39 , -.46 , .36 , .57 , -.7 , .15 , .55 , -.46 , -.02 , .53 , -
.14,-    .11 , .49 , .18 , -.2 , .4 , .47 , -.35 , .26 , .72 , -     .56,
.15,1,-.74   } ; int x , y , o ; char b [ 1760 ] ; int P ( ) {   X=c *p[0]+
s*p[2];Y=p[1];   Z = c *p [ 2 ] -s *p [ 0 ] ; x = 40 +( X    -Z) *8.5;y=11-
(2*Y-X-Z)*2.45;o=x   +80 *y ; return y >= 0 && y < 22    && x >=0&&x<80;}
int main(int n,char**a   ) { float A , u , v , m [   3],q ,t = 0, N,L,w;int
k,f,i=n>1?atoi(a[1]):-1,j,   d , e ; for (/**/   printf ("\x1b[2J" ); i--;t
+=.012){memset(b,32,1760);/**/   memset (    z, 0,7040 );memset (g,0 ,7040)
;q=t-(int)t;q=q<.5?0:q*2-1;q*=q*(3   -   2 *q);A=(( int)t +q ) *1.5708 ;c=
cos(A);s=sin(A);for(f=6;f--;)for(u=   -1 ;u< 1 ; u+=.015 ) for( /*@*/ v= -1
;v<1;v+=.015){k=f%3;m[0]=m[1]=m[2]=0; m[k]=p[ k]= f<3?1: -1;p[(k+1)%3] = u;
p[(k+2)%3]=v;N=c*m[0]+s*m[2];L=c*m[2] -s*m[0] ; if(N+m[1]+L> 0&& P() ){q=X+
Y+Z+5+(fabs(u)>.96||fabs(v)>.96)*.2;  if (q>z [o] ){z[o]=q;L=.33 +.34 *N+
.11*m[1]+.67*L;o[b]=fabs(u)>.96||fabs (v )> .96?35:fabs(u-.03)<.1 && fabs (
v+.62)<.12&&!f?64:((int)(u*29+31)*57^ (int )(v *31+37)*93 +f)%41?1+(int ) (
L*7):42;}}}for(k=0;k<99;k++){p[0]=sin (k*7.1) ; p[1]=sin (k*3.3);p[2]=sin(
k*5.7);if(P())o[b]=k%5?46:42;}for(k=0 ;k< 33; k+= 3 ) for(u=0;u< 1;u +=.02)
{for(j=0;j<3;j++)p[j]=T[k+j]+(T[k+j+3 ]-T[k+j])*u;q=fabs (p[0] );if(fabs(p[
 1])>q)q=fabs(p[1]);if(fabs(p[2])>q)q =fabs(p[2]); w=1-.5*(1 -q); if(P())
     for(d= -3 ;d<4;d++)for(e= -1 ;e< 2;e++)if( x+d>= 0&& x +d<80&& y
         +e>=0&&y+e<22)g[o+d+80*e]+=w *.09/(1+d*d*.25+e*e*1.5 ); }
             for(printf("\x1b[H"),k=0 ;k<1760 ;k++) putchar(k%
                 80?b[k]<9?".,-~:;=!" "%&$$" [b[k]-1 +(int
                     )(g[k]>3?3:g[k]) ]: b[ k]:10);
                         usleep(30000 );} }/*...*/
                             /*void*/ /*....*/
                                 /**/ /**/

/* cc cube-through.c -o cube -lm && ./cube */
